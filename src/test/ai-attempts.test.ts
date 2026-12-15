import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiAttempt } from "@/shared/contracts/ai-attempts";
import { setServerServices } from "@/shared/infra/server-services.server";
import { attemptBand, modelFactors, resetMinute } from "@/entities/ops/ai-metering";
import { tariffFor, tariffInventory } from "@/shared/infra/ai-tariffs.server";

vi.stubEnv("PROVIDER_RPM", "0");
vi.stubEnv("PROVIDER_TIMEOUT_MS", "0");
const { chatCompletionOnce, resetProviderState } = await import("@/shared/infra/ai-proxy.server");
vi.unstubAllEnvs();

const model = "deeprelay/glm-5.4";
const data = {
  model,
  system: "private instruction",
  prompt: "private text",
  json: true,
  provider: "deeprelay",
  tier: "tier2" as const,
};
const attempts: AiAttempt[] = [];
const reply = (content = "{}") =>
  new Response(
    JSON.stringify({
      model: "glm-5.4",
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 120, completion_tokens: 10 },
    }),
  );
beforeEach(() => {
  resetProviderState();
  attempts.length = 0;
  for (const p of ["GROQ", "OPENROUTER", "MISTRAL"]) vi.stubEnv(p + "_API_KEY", "");
  vi.stubEnv("AI_SKIP_PROVIDERS", "");
  vi.stubEnv("DEEPRELAY_API_KEY", "synthetic");
  vi.stubEnv("NVIDIA_API_KEY", "synthetic");
  vi.stubEnv("DEEPRELAY_MODEL_MULTIPLIERS", JSON.stringify({ [model]: 12, standard: 1 }));
  vi.stubEnv("NVIDIA_BUDGET_ACCOUNT", "test_free");
  vi.stubEnv("AI_BUDGET_TEST_FREE_TYPE", "free");
  vi.stubEnv("DEEPRELAY_BUDGET_ACCOUNT", "test_paid");
  vi.stubEnv("AI_BUDGET_TEST_PAID_TYPE", "quota");
  setServerServices({
    aiUsage: {
      record: vi.fn(),
      since: async () => [],
      recordAttempt: async (row) => {
        attempts.push(row);
      },
    },
  });
});
afterEach(() => {
  setServerServices(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("physical AI attempt metering", () => {
  it.each(["entailment", "challenge", "jury", "extraction_tier2"] as const)(
    "prices the sent provider/model for %s without modifying the request",
    async (purpose) => {
      const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply());
      vi.stubGlobal("fetch", fetch);
      const result = await chatCompletionOnce({ ...data, purpose });
      expect(result.ok).toBe(true);
      expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({
        model,
        messages: [
          { role: "system", content: data.system },
          { role: "user", content: data.prompt },
        ],
        response_format: { type: "json_object" },
      });
      await vi.waitFor(() => expect(attempts).toHaveLength(1));
      expect(attempts[0]).toMatchObject({
        provider: "deeprelay",
        model,
        reportedModel: "glm-5.4",
        tier: "tier2",
        purpose,
        kind: "first",
        input: 120,
        output: 10,
        inputFactor: 12,
        outputFactor: 12,
        inputSource: "configured",
        callerFunded: false,
        outcome: "success",
      });
      expect(JSON.stringify(attempts)).not.toMatch(/synthetic|private/);
    },
  );
  it("distinguishes default, explicitly configured and free pricing for the same ID", () => {
    expect(tariffFor("nvidia", model)).toMatchObject({ input: 0, output: 0, outputSource: "free" });
    expect(tariffFor("deeprelay", "standard")).toMatchObject({
      input: 1,
      inputSource: "configured",
    });
    expect(tariffFor("deeprelay", "unknown")).toMatchObject({ input: 1, inputSource: "default" });
    expect(modelFactors({ input: 1.75, output: -1 }, false)).toMatchObject({
      input: 1.75,
      output: 1,
      outputSource: "default",
    });
    expect(resetMinute("SUN@23:59")).toBe(10079);
    expect([4000, 4001, 20001, 60001].map(attemptBand)).toEqual(["≤1k", "1k–5k", "5k–15k", ">15k"]);
  });
  it("separates timeouts from successful fallbacks and ignores reply ID for billing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NVIDIA_TIER2_MODEL", model);
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const fetch = vi
      .fn()
      .mockImplementationOnce(async () => {
        now += 20000;
        throw Object.assign(new Error(), { name: "TimeoutError" });
      })
      .mockImplementationOnce(async () => {
        now += 30000;
        return reply();
      });
    vi.stubGlobal("fetch", fetch);
    await chatCompletionOnce({ ...data, provider: "" });
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts.find((a) => a.kind === "first")).toMatchObject({
      outcome: "timeout",
      durationMs: 20000,
      input: null,
    });
    expect(attempts.find((a) => a.kind === "fallback")).toMatchObject({
      outcome: "success",
      durationMs: 30000,
      model,
      provider: "nvidia",
      outputFactor: 0,
      callerFunded: false,
    });
    expect(new Set(attempts.map((a) => a.id)).size).toBe(2);
  });
  it("keeps unusable metered replies separate from externally funded calls without usage", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(reply("invalid"))
        .mockResolvedValueOnce(new Response("invalid envelope")),
    );
    await chatCompletionOnce(data);
    await chatCompletionOnce({ ...data, apiKey: "user-secret" });
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[0]).toMatchObject({ outcome: "unusable", output: 10 });
    expect(attempts[1]).toMatchObject({ outcome: "unusable", output: null, callerFunded: true });
  });
  it("groups reader roles by provider and sent model", async () => {
    vi.stubEnv("VERIFIER_PROVIDERS", "deeprelay");
    vi.stubEnv("VERIFIER_DEEPRELAY_MODEL", model);
    vi.stubEnv("CHALLENGER_READERS", "deeprelay:" + model);
    vi.stubEnv("JURY_READERS", "deeprelay:" + model + ",nvidia:other-family");
    const rows = await tariffInventory();
    expect(rows.find((r) => r.provider === "deeprelay" && r.model === model)?.roles).toEqual(
      expect.arrayContaining(["Verifier", "Challenger", "Jury"]),
    );
  });
});
