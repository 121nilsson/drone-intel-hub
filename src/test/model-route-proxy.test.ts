import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelRoute } from "@/shared/contracts/model-route-repo";
import { setServerServices } from "@/shared/infra/server-services.server";
import { exploreBucket, exploresThis, EXPLORATION_SHARE } from "@/shared/infra/model-route-order";

process.env["PROVIDER_RPM"] = "0";
process.env["PROVIDER_TIMEOUT_MS"] = "0";
const { chatCompletionOnce, resetProviderState } = await import("@/shared/infra/ai-proxy.server");
const { resetModelRoutes } = await import("@/shared/infra/model-route.server");
// Here and not in the test: loading it takes over a second, which a busy machine turned into a
// timeout of the test.
const { probeTransport } = await import("@/shared/infra/evaluation/probes.server");

const ENV = [
  "NVIDIA_API_KEY",
  "GROQ_API_KEY",
  "NVIDIA_BASE_URL",
  "MODEL_ROUTE",
  "AI_SKIP_PROVIDERS",
];
const saved: Record<string, string | undefined> = {};
const NVIDIA_MODEL = "nvidia/nemotron-3-super-120b-a12b";
const GROQ_MODEL = "openai/gpt-oss-20b";

const route = (over: Partial<ModelRoute> = {}): ModelRoute => ({
  tier: "tier1",
  provider: "groq",
  model: GROQ_MODEL,
  appliedAt: "2026-12-10T00:00:00Z",
  basis: {} as never,
  previous: null,
  ...over,
});

let stored: ModelRoute[];
let loadError: Error | null;
let seen: { host: string; model: string }[];

beforeEach(() => {
  resetProviderState();
  resetModelRoutes();
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env["NVIDIA_API_KEY"] = "k1";
  process.env["GROQ_API_KEY"] = "k2";
  process.env["NVIDIA_BASE_URL"] = "https://integrate.api.nvidia.com/v1";
  stored = [];
  loadError = null;
  seen = [];
  setServerServices({
    backend: { capabilities: { sql: true } } as never,
    aiUsage: { record: async () => {}, since: async () => [] },
    modelRoutes: {
      all: async () => {
        if (loadError) throw loadError;
        return stored;
      },
      put: async () => {},
      remove: async () => {},
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? "{}") as { model: string };
      seen.push({ host: new URL(String(url)).host, model: body.model });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), {
        status: 200,
      });
    }),
  );
});

afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setServerServices(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const call = (
  purpose: string | undefined,
  prompt = "a post that is never explored",
  tier = "tier1",
) =>
  chatCompletionOnce({
    model: NVIDIA_MODEL,
    tier: tier as "tier1",
    system: "s",
    prompt,
    json: true,
    ...(purpose ? { purpose: purpose as never } : {}),
  });

/** A prompt that lands in (or out of) the exploration bucket. */
const promptWhere = (explores: boolean) => {
  for (let i = 0; ; i++)
    if (exploresThis({ system: "s", prompt: `post ${i}` }) === explores) return `post ${i}`;
};

describe("stored routes in the proxy", () => {
  it("keeps the configured order when no route is stored", async () => {
    await call("extraction_tier1", promptWhere(false));
    expect(seen[0]).toEqual({ host: "integrate.api.nvidia.com", model: NVIDIA_MODEL });
  });

  it("tries the routed provider first, with its own model for the tier", async () => {
    stored = [route()];
    await call("extraction_tier1", promptWhere(false));
    expect(seen).toEqual([{ host: "api.groq.com", model: GROQ_MODEL }]);
  });

  it("does not reorder a purpose that is not extraction", async () => {
    stored = [route()];
    for (const purpose of ["entailment", "jury", "controls", "translate", "requote", undefined])
      await call(purpose, promptWhere(true));
    expect(seen.every((s) => s.host === "integrate.api.nvidia.com")).toBe(true);
  });

  it("orders a call by the purpose it stands in for, and never explores with it", async () => {
    stored = [route()];
    // The probes' own transport: what an extractor sends, relabelled as a probe.
    const send = probeTransport();
    const probe = (prompt: string, purpose?: string) =>
      send({
        model: NVIDIA_MODEL,
        tier: "tier1",
        system: "s",
        prompt,
        json: true,
        ...(purpose ? { purpose: purpose as never } : {}),
      });
    // A probe of an extraction call is read by the routed pair, also where extraction would explore.
    await probe(promptWhere(true), "extraction_tier1");
    await probe(promptWhere(false), "extraction_tier1");
    expect(seen).toEqual([
      { host: "api.groq.com", model: GROQ_MODEL },
      { host: "api.groq.com", model: GROQ_MODEL },
    ]);
    // A probe's requote call, and a probe that names nothing, keep the configured order.
    seen = [];
    await probe(promptWhere(false), "requote");
    await probe(promptWhere(false));
    expect(seen.every((s) => s.host === "integrate.api.nvidia.com")).toBe(true);
  });

  it("the browser's proxy drops the field, so only a server caller can ask for another order", () => {
    const source = readFileSync("src/shared/infra/ai-proxy.functions.ts", "utf8");
    expect(source).toMatch(/const \{ images: _images, routeAs: _routeAs, \.\.\.input \} = data;/);
    expect(source).toMatch(/return chatCompletionOnce\(input\);/);
  });

  it("ignores a route whose pair is not in the configured chain", async () => {
    stored = [route({ model: "groq/some-model-the-operator-never-set" })];
    await call("extraction_tier1", promptWhere(false));
    expect(seen[0]!.host).toBe("integrate.api.nvidia.com");
    stored = [route({ provider: "mistral", model: "ministral-14b-2512" })];
    resetModelRoutes();
    await call("extraction_tier1", promptWhere(false));
    expect(seen[1]!.host).toBe("integrate.api.nvidia.com");
  });

  it("a route for tier 2 does not move tier 1", async () => {
    stored = [route({ tier: "tier2" })];
    await call("extraction_tier1", promptWhere(false));
    expect(seen[0]!.host).toBe("integrate.api.nvidia.com");
  });

  it("a registry failure leaves the configured order and the call succeeds", async () => {
    loadError = new Error("connection refused");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await call("extraction_tier1", promptWhere(false));
    expect(r.ok).toBe(true);
    expect(seen[0]!.host).toBe("integrate.api.nvidia.com");
  });

  it("a registry that hangs does not stall the call", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setServerServices({
      backend: { capabilities: { sql: true } } as never,
      aiUsage: { record: async () => {}, since: async () => [] },
      modelRoutes: {
        all: () => new Promise(() => {}),
        put: async () => {},
        remove: async () => {},
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = call("extraction_tier1", promptWhere(false));
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await pending).ok).toBe(true);
    vi.useRealTimers();
  });

  it("with the switch off reads no route and explores nothing", async () => {
    process.env["MODEL_ROUTE"] = "off";
    const all = vi.fn(async () => [route()]);
    setServerServices({
      backend: { capabilities: { sql: true } } as never,
      aiUsage: { record: async () => {}, since: async () => [] },
      modelRoutes: { all, put: async () => {}, remove: async () => {} },
    });
    await call("extraction_tier1", promptWhere(false));
    await call("extraction_tier1", promptWhere(true));
    expect(all).not.toHaveBeenCalled();
    expect(seen.map((s) => s.host)).toEqual([
      "integrate.api.nvidia.com",
      "integrate.api.nvidia.com",
    ]);
  });
});

describe("exploration", () => {
  it("sends the same input the same way, and about 5 % of inputs the other way", () => {
    let explored = 0;
    for (let i = 0; i < 4000; i++) {
      const input = { system: "s", prompt: `post ${i}` };
      expect(exploresThis(input)).toBe(exploresThis({ ...input }));
      if (exploresThis(input)) explored++;
    }
    expect(explored / 4000).toBeGreaterThan(EXPLORATION_SHARE - 0.02);
    expect(explored / 4000).toBeLessThan(EXPLORATION_SHARE + 0.02);
    expect(exploreBucket({ system: "s", prompt: "x" })).toBe(
      exploreBucket({ system: "s", prompt: "x" }),
    );
  });

  it("tries the next candidate first for an extraction call in the bucket, and a retry goes the same way", async () => {
    const prompt = promptWhere(true);
    await call("extraction_tier1", prompt);
    await call("extraction_tier1", prompt);
    expect(seen.map((s) => s.host)).toEqual(["api.groq.com", "api.groq.com"]);
    expect(seen[0]!.model).toBe(GROQ_MODEL);
  });

  it("never applies to the second reader, the jury, controls or translation", async () => {
    const prompt = promptWhere(true);
    for (const purpose of [
      "entailment",
      "jury",
      "controls",
      "translate",
      "contradiction",
      "requote",
    ])
      await call(purpose, prompt);
    expect(seen.every((s) => s.host === "integrate.api.nvidia.com")).toBe(true);
  });
});
