import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiUsageRecord, AiUsageRepo } from "@/shared/contracts/ai-usage-repo";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";

/**
 * The proxy's one accounting point: every completed reply is recorded with the provider and model
 * that answered, the caller's purpose and the provider's own token counts, never an estimate. The
 * transport is the real one with only fetch stubbed (see provider-fallback.test.ts).
 */
process.env["PROVIDER_RPM"] = "0";
process.env["PROVIDER_TIMEOUT_MS"] = "0";
const { chatCompletionOnce, resetProviderState } = await import("@/shared/infra/ai-proxy.server");
const { resetAiUsageWarning } = await import("@/shared/infra/ai-usage.server");

const ENV = ["NVIDIA_API_KEY", "GROQ_API_KEY", "NVIDIA_BASE_URL", "AI_TIER2_PRIMARY"];
const saved: Record<string, string | undefined> = {};
let calls: AiUsageRecord[];
let repo: AiUsageRepo;

beforeEach(() => {
  resetProviderState();
  resetAiUsageWarning();
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env["NVIDIA_BASE_URL"] = "https://integrate.api.nvidia.com/v1";
  calls = [];
  repo = {
    record: async (c) => {
      calls.push(c);
    },
    since: async () => [],
  };
  setServerServices({ aiUsage: repo });
});

afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setServerServices(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const reply = (usage?: object) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content: '{"ok":true}' } }],
      ...(usage ? { usage } : {}),
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

const input = (extra: object = {}) => ({
  model: "m-1",
  system: "s",
  prompt: "p",
  json: true,
  ...extra,
});

describe("AI spend accounting in the proxy", () => {
  it("records provider, model, purpose and the provider's token counts", async () => {
    process.env["GROQ_API_KEY"] = "k";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ prompt_tokens: 120, completion_tokens: 30 })),
    );
    const r = await chatCompletionOnce(input({ purpose: "requote" }));
    expect(r.ok).toBe(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      purpose: "requote",
      provider: "groq",
      model: "m-1",
      input: 120,
      output: 30,
    });
  });

  it("records a reply without usage as a call with unknown tokens, not an estimate", async () => {
    process.env["GROQ_API_KEY"] = "k";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply()),
    );
    await chatCompletionOnce(input({ purpose: "briefing", json: false }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ purpose: "briefing", input: null, output: null });
  });

  it("counts a call that states no purpose, or a purpose it does not know, as unlabelled", async () => {
    process.env["GROQ_API_KEY"] = "k";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ prompt_tokens: 1, completion_tokens: 1 })),
    );
    await chatCompletionOnce(input());
    await chatCompletionOnce(input({ purpose: "made-up" }));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls.map((c) => c.purpose)).toEqual(["unlabelled", "unlabelled"]);
  });

  it("does not fail the call when recording fails, and logs once", async () => {
    process.env["GROQ_API_KEY"] = "k";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setServerServices({
      aiUsage: {
        record: async () => {
          throw new Error("db down");
        },
        since: async () => [],
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ prompt_tokens: 1, completion_tokens: 1 })),
    );
    const a = await chatCompletionOnce(input({ purpose: "requote" }));
    const b = await chatCompletionOnce(input({ purpose: "requote" }));
    expect(a.ok && b.ok).toBe(true);
    await vi.waitFor(() =>
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("[ai-usage]"))).toHaveLength(1),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("[ai-usage]"))).toHaveLength(1);
  });

  it("records the provider that actually answered after a fall-through, once", async () => {
    process.env["NVIDIA_API_KEY"] = "k-nv";
    process.env["GROQ_API_KEY"] = "k-gq";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) =>
        new URL(String(url)).host.includes("nvidia")
          ? new Response("no such model", { status: 404, statusText: "Not Found" })
          : reply({ prompt_tokens: 10, completion_tokens: 5 }),
      ),
    );
    const r = await chatCompletionOnce(input({ tier: "tier2", purpose: "extraction_tier2" }));
    expect(r.ok).toBe(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      purpose: "extraction_tier2",
      provider: r.ok ? r.provider : "",
      input: 10,
      output: 5,
    });
    expect(calls[0]!.provider).toBe("groq");
  });

  it("leaves the ceiling's own counter alone", async () => {
    process.env["GROQ_API_KEY"] = "k";
    const usedToday = vi.fn(async () => ({ input: 0, output: 0 }));
    const recordUsage = vi.fn(async () => {});
    setServerServices({
      aiUsage: repo,
      verification: { ...nullVerificationRepo, usedToday, recordUsage },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ prompt_tokens: 9, completion_tokens: 9 })),
    );
    await chatCompletionOnce(input({ purpose: "entailment" }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(recordUsage).not.toHaveBeenCalled();
    expect(usedToday).not.toHaveBeenCalled();
  });
});
