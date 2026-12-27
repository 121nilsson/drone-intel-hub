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
  vi.stubEnv("DEEPRELAY_MAX_OUTPUT_TOKENS", "");
  vi.stubEnv("GROQ_MAX_OUTPUT_TOKENS", "");
  vi.stubEnv("DEEPRELAY_TIER1_REASONING_EFFORT", "");
  vi.stubEnv("DEEPRELAY_TIER2_REASONING_EFFORT", "");
  vi.stubEnv("DEEPRELAY_API_KEY", "synthetic");
  vi.stubEnv("NVIDIA_API_KEY", "synthetic");
  vi.stubEnv("DEEPRELAY_MODEL_MULTIPLIERS", JSON.stringify({ [model]: 12, standard: 1 }));
  vi.stubEnv("NVIDIA_BUDGET_ACCOUNT", "test_free");
  vi.stubEnv("AI_BUDGET_TEST_FREE_TYPE", "free");
  vi.stubEnv("DEEPRELAY_BUDGET_ACCOUNT", "");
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
    "prices the sent provider/model and bounds output for %s",
    async (purpose) => {
      const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply());
      vi.stubGlobal("fetch", fetch);
      const result = await chatCompletionOnce({ ...data, purpose });
      expect(result).toMatchObject({ ok: true, provider: "deeprelay" });
      expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({
        model,
        max_tokens: purpose === "extraction_tier2" ? 16384 : 8192,
        temperature: 0,
        ...(purpose === "extraction_tier2" ? { reasoning_effort: "high" } : {}),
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
  it("applies the provider ceiling, permits opt-out and leaves caller endpoints alone", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply());
    vi.stubGlobal("fetch", fetch);
    const request = { ...data, purpose: "requote" as const };
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    await chatCompletionOnce(request);
    expect(body(0).max_tokens).toBe(8192);
    vi.stubEnv("DEEPRELAY_MAX_OUTPUT_TOKENS", "1000");
    await chatCompletionOnce(request);
    expect(body(1).max_tokens).toBe(1000);
    await chatCompletionOnce({ ...request, apiKey: "test", baseUrl: "https://example.invalid" });
    expect(body(2)).not.toHaveProperty("max_tokens");
    vi.stubEnv("DEEPRELAY_MAX_OUTPUT_TOKENS", "0");
    await chatCompletionOnce(request);
    expect(body(3)).not.toHaveProperty("max_tokens");
    vi.stubEnv("GROQ_API_KEY", "synthetic");
    await chatCompletionOnce({ ...request, provider: "groq" });
    expect(body(4).max_completion_tokens).toBe(8192);
    expect(body(4)).not.toHaveProperty("max_tokens");
  });

  it.each([true, false])(
    "charges truncated replies without returning partial content (json=%s)",
    async (json) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [{ finish_reason: "length", message: { content: '{"looks":"valid"}' } }],
              usage: { prompt_tokens: 110, completion_tokens: 4096 },
            }),
          ),
      );
      vi.stubGlobal("fetch", fetch);
      const result = await chatCompletionOnce({ ...data, json, purpose: "procurement" });
      expect(result).toMatchObject({
        ok: false,
        outage: false,
        error: expect.stringContaining("truncated"),
      });
      // Cut at our limit, then once more without it; the provider's own cut is final.
      expect(fetch).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(attempts).toHaveLength(2));
      expect(attempts.map((a) => [a.kind, a.outcome, a.output])).toEqual([
        ["first", "unusable", 4096],
        ["retry", "unusable", 4096],
      ]);
    },
  );

  it("sends a reply cut at its output limit once more without the limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cut = new Response(
      JSON.stringify({
        choices: [{ finish_reason: "length", message: { content: '{"partial":' } }],
        usage: { prompt_tokens: 110, completion_tokens: 8192 },
      }),
    );
    const fetch = vi
      .fn(async (_url: string, _init: RequestInit) => reply('{"ok":true}'))
      .mockResolvedValueOnce(cut);
    vi.stubGlobal("fetch", fetch);
    const result = await chatCompletionOnce({ ...data, purpose: "adjudication" });
    expect(result).toMatchObject({ ok: true, content: '{"ok":true}' });
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    expect(body(0).max_tokens).toBe(8192);
    expect(body(1)).not.toHaveProperty("max_tokens");
    // The next call is limited again: only a refusal of the limit is remembered.
    await chatCompletionOnce({ ...data, purpose: "adjudication" });
    expect(body(2).max_tokens).toBe(8192);
  });

  it("remembers a timeout when the retry is then refused", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
      const fetch = vi
        .fn(async () => new Response("down", { status: 401 }))
        .mockRejectedValueOnce(timeout);
      vi.stubGlobal("fetch", fetch);
      const call = chatCompletionOnce(data);
      await vi.runAllTimersAsync();
      expect(await call).toMatchObject({ ok: false, outage: true, unanswered: true });
      expect(fetch).toHaveBeenCalledTimes(2);
      const refused = await chatCompletionOnce(data);
      expect(refused).toMatchObject({ ok: false, outage: true });
      expect(refused).not.toHaveProperty("unanswered");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not send a system review's cut reply again: the loop asks its next reader", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cut = { choices: [{ finish_reason: "length", message: { content: "" } }] };
    const fetch = vi.fn(async () => new Response(JSON.stringify(cut)));
    vi.stubGlobal("fetch", fetch);
    // Not an outage: the reader took the question, and the loop marks the system by that.
    expect(await chatCompletionOnce({ ...data, purpose: "identity" })).toMatchObject({
      ok: false,
      outage: false,
      unanswered: true,
      error: expect.stringContaining("truncated"),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    "This model's maximum context length is 8192 tokens. However, you requested 20000 tokens (3616 in the messages, 16384 in the completion).",
    "`max_completion_tokens` must be less than or equal to `8192`, the maximum value for `max_completion_tokens` is less than the `context_window` for this model",
  ])("drops an output limit the model refuses and remembers it: %s", async (message) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const refusal = new Response(JSON.stringify({ error: { message } }), { status: 400 });
    const fetch = vi
      .fn(async (_url: string, _init: RequestInit) => reply())
      .mockResolvedValueOnce(refusal);
    vi.stubGlobal("fetch", fetch);
    const result = await chatCompletionOnce({ ...data, purpose: "extraction_tier2" });
    expect(result).toMatchObject({ ok: true, provider: "deeprelay" });
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    expect(body(0).max_tokens).toBe(16384);
    expect(body(1)).not.toHaveProperty("max_tokens");
    await chatCompletionOnce({ ...data, purpose: "extraction_tier2" });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(body(2)).not.toHaveProperty("max_tokens");
  });

  it("reads JSON at temperature 0, leaves prose and caller endpoints at the default", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply("a summary"));
    vi.stubGlobal("fetch", fetch);
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    await chatCompletionOnce({ ...data, purpose: "extraction_tier1" });
    expect(body(0).temperature).toBe(0);
    await chatCompletionOnce({ ...data, json: false, purpose: "briefing" });
    expect(body(1)).not.toHaveProperty("temperature");
    await chatCompletionOnce({ ...data, apiKey: "test", baseUrl: "https://example.invalid" });
    expect(body(2)).not.toHaveProperty("temperature");
    vi.stubEnv("DEEPRELAY_JSON_TEMPERATURE", "default");
    await chatCompletionOnce({ ...data, purpose: "extraction_tier1" });
    expect(body(3)).not.toHaveProperty("temperature");
  });

  it("drops a temperature the model refuses and remembers it, keeping the output limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const message =
      "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.";
    const refusal = new Response(JSON.stringify({ error: { message } }), { status: 400 });
    const fetch = vi
      .fn(async (_url: string, _init: RequestInit) => reply())
      .mockResolvedValueOnce(refusal);
    vi.stubGlobal("fetch", fetch);
    const result = await chatCompletionOnce({ ...data, purpose: "entailment" });
    expect(result).toMatchObject({ ok: true, provider: "deeprelay" });
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    expect(body(0).temperature).toBe(0);
    expect(body(1)).not.toHaveProperty("temperature");
    expect(body(1).max_tokens).toBe(8192);
    await chatCompletionOnce({ ...data, purpose: "entailment" });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(body(2)).not.toHaveProperty("temperature");
  });

  it("bounds the thinking of a deep extraction and of the probe that stands in for one", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply());
    vi.stubGlobal("fetch", fetch);
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    const deep = { ...data, purpose: "extraction_tier2" as const };
    await chatCompletionOnce({ ...data, purpose: "probe", routeAs: "extraction_tier2" });
    expect(body(0).reasoning_effort).toBe("high");
    await chatCompletionOnce({ ...data, purpose: "identity" });
    expect(body(1)).toMatchObject({ reasoning_effort: "high", max_tokens: 8192 });
    fetch.mockClear();
    await chatCompletionOnce({ ...data, purpose: "entailment" });
    expect(body(0)).not.toHaveProperty("reasoning_effort");
    // Another provider's own scale: it keeps its default.
    vi.stubEnv("GROQ_API_KEY", "synthetic");
    await chatCompletionOnce({ ...deep, provider: "groq" });
    expect(body(1)).not.toHaveProperty("reasoning_effort");
    await chatCompletionOnce({ ...deep, apiKey: "test", baseUrl: "https://example.invalid" });
    expect(body(2)).not.toHaveProperty("reasoning_effort");
    vi.stubEnv("DEEPRELAY_TIER2_REASONING_EFFORT", "default");
    await chatCompletionOnce(deep);
    expect(body(3)).not.toHaveProperty("reasoning_effort");
    vi.stubEnv("DEEPRELAY_TIER2_REASONING_EFFORT", "medium");
    await chatCompletionOnce(deep);
    expect(body(4).reasoning_effort).toBe("medium");
  });

  it("asks a first reading to think a little, with a level of its own to set", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply());
    vi.stubGlobal("fetch", fetch);
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    const first = { ...data, purpose: "extraction_tier1" as const };
    vi.stubEnv("DEEPRELAY_TIER2_REASONING_EFFORT", "medium");
    await chatCompletionOnce(first);
    expect(body(0).reasoning_effort).toBe("low");
    vi.stubEnv("DEEPRELAY_TIER1_REASONING_EFFORT", "default");
    await chatCompletionOnce(first);
    expect(body(1)).not.toHaveProperty("reasoning_effort");
  });

  describe("a first reading that thought until it was stopped", () => {
    const cut = () =>
      new Response(
        JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "" } }] }),
      );
    const late = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });
    // Not pinned to a provider: with NVIDIA behind it, the call still gets its second try here.
    const { provider: _pinned, ...chained } = data;
    const first = { ...chained, tier: "tier1" as const, purpose: "extraction_tier1" as const };
    const sent = (fetch: { mock: { calls: unknown[][] } }) =>
      fetch.mock.calls.map((c) => {
        const b = JSON.parse(String((c[1] as RequestInit).body)) as Record<string, unknown>;
        return [b["reasoning_effort"], b["max_tokens"]];
      });
    const answering = () => vi.fn(async (_url: string, _init: RequestInit) => reply());

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.stubEnv("GROQ_API_KEY", "synthetic");
    });

    it.each([
      ["its reply was cut", (f: ReturnType<typeof answering>) => f.mockResolvedValueOnce(cut())],
      ["it timed out", (f: ReturnType<typeof answering>) => f.mockRejectedValueOnce(late())],
      [
        "its reply stopped halfway",
        (f: ReturnType<typeof answering>) => {
          const stalled = reply();
          vi.spyOn(stalled, "text").mockRejectedValue(late());
          return f.mockResolvedValueOnce(stalled);
        },
      ],
    ])("is asked once more without thinking when %s", async (_why, fail) => {
      const fetch = fail(answering());
      vi.stubGlobal("fetch", fetch);
      expect(await chatCompletionOnce(first)).toMatchObject({ ok: true, provider: "deeprelay" });
      expect(sent(fetch)).toEqual([
        ["low", 16384],
        ["none", 16384],
      ]);
      // Only that call: the next post is read with a little thinking again.
      await chatCompletionOnce(first);
      expect(sent(fetch)[2]).toEqual(["low", 16384]);
    });

    it("has that try once, and is then not sent again without a limit", async () => {
      const fetch = vi.fn(async (_url: string, _init: RequestInit) => cut());
      vi.stubGlobal("fetch", fetch);
      expect(await chatCompletionOnce({ ...first, provider: "deeprelay" })).toMatchObject({
        ok: false,
        unanswered: true,
      });
      expect(sent(fetch)).toEqual([
        ["low", 16384],
        ["none", 16384],
      ]);
    });

    it("still gets it when the post before it timed out, and parks a model that is late twice", async () => {
      const nvidia = (url: string) => url.includes("nvidia");
      const calls: string[] = [];
      let lateLeft = 3;
      const fetch = vi.fn(async (url: string, _init: RequestInit) => {
        calls.push(nvidia(url) ? "nvidia" : "deeprelay");
        if (!nvidia(url) && lateLeft-- > 0) throw late();
        return reply();
      });
      vi.stubGlobal("fetch", fetch);
      // Another purpose's timeout, one short of the cooldown.
      await chatCompletionOnce({ ...first, purpose: "entailment" });
      expect(calls).toEqual(["deeprelay", "nvidia"]);
      // Late with and without thinking: the next provider answers, and the model rests.
      await chatCompletionOnce(first);
      expect(calls.slice(2)).toEqual(["deeprelay", "deeprelay", "nvidia"]);
      await chatCompletionOnce(first);
      expect(calls.slice(5)).toEqual(["nvidia"]);
      // One row per send.
      await vi.waitFor(() => expect(attempts).toHaveLength(6));
      expect(attempts.map((a) => a.outcome)).toEqual([
        "timeout",
        "success",
        "timeout",
        "timeout",
        "success",
        "success",
      ]);
    });

    it("remembers a refused effort without taking tier 2's own level away", async () => {
      const refused = new Response(
        JSON.stringify({ error: { message: "reasoning_effort 'none' is not supported" } }),
        { status: 400 },
      );
      const fetch = answering().mockResolvedValueOnce(cut()).mockResolvedValueOnce(refused);
      vi.stubGlobal("fetch", fetch);
      expect(await chatCompletionOnce(first)).toMatchObject({ ok: true, provider: "deeprelay" });
      expect(sent(fetch).map((s) => s[0])).toEqual(["low", "none", undefined]);
      await chatCompletionOnce({ ...data, purpose: "extraction_tier2" });
      expect(sent(fetch)[3]?.[0]).toBe("high");
      // The next cut reply goes the old way, once more without a limit.
      fetch.mockClear();
      fetch.mockResolvedValueOnce(cut());
      await chatCompletionOnce(first);
      expect(sent(fetch)).toEqual([
        ["low", 16384],
        ["low", undefined],
      ]);
    });

    it("still has that try, and tier 2 its level, on a model that refuses the first one", async () => {
      const refused = new Response(
        JSON.stringify({ error: { message: "reasoning_effort 'low' is not supported" } }),
        { status: 400 },
      );
      const fetch = answering().mockResolvedValueOnce(refused);
      vi.stubGlobal("fetch", fetch);
      await chatCompletionOnce(first);
      fetch.mockResolvedValueOnce(cut());
      await chatCompletionOnce(first);
      await chatCompletionOnce({ ...data, purpose: "extraction_tier2" });
      expect(sent(fetch).map((s) => s[0])).toEqual(["low", undefined, undefined, "none", "high"]);
    });

    it("goes for the probe that stands in for one, and for no other provider", async () => {
      const probe = { ...data, purpose: "probe" as const, routeAs: "extraction_tier1" as const };
      const fetch = answering().mockResolvedValueOnce(cut());
      vi.stubGlobal("fetch", fetch);
      await chatCompletionOnce(probe);
      expect(sent(fetch).map((s) => s[0])).toEqual(["low", "none"]);
      const other = answering().mockResolvedValueOnce(cut());
      vi.stubGlobal("fetch", other);
      await chatCompletionOnce({ ...first, provider: "groq", model: "m" });
      expect(sent(other).map((s) => s[0])).toEqual([undefined, undefined]);
    });
  });

  it("drops a reasoning effort the model refuses and remembers it, keeping the rest", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const message = "`reasoning_effort` is not supported with this model";
    const refusal = new Response(JSON.stringify({ error: { message } }), { status: 400 });
    const fetch = vi
      .fn(async (_url: string, _init: RequestInit) => reply())
      .mockResolvedValueOnce(refusal);
    vi.stubGlobal("fetch", fetch);
    const deep = { ...data, purpose: "extraction_tier2" as const };
    expect(await chatCompletionOnce(deep)).toMatchObject({ ok: true, provider: "deeprelay" });
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    expect(body(0).reasoning_effort).toBe("high");
    expect(body(1)).not.toHaveProperty("reasoning_effort");
    expect(body(1)).toMatchObject({ max_tokens: 16384, temperature: 0 });
    await chatCompletionOnce(deep);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(body(2)).not.toHaveProperty("reasoning_effort");
  });

  it("gives up on a 400 that has nothing to do with the output limit", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "Invalid message role" } }), {
          status: 400,
        }),
    );
    vi.stubGlobal("fetch", fetch);
    const result = await chatCompletionOnce({ ...data, purpose: "extraction_tier2" });
    expect(result).toMatchObject({ ok: false });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("sizes a translation's limit by its source, within a small model's context", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => reply("text"));
    vi.stubGlobal("fetch", fetch);
    const body = (i: number) => JSON.parse(String(fetch.mock.calls[i]![1].body));
    const translate = { ...data, json: false, purpose: "translate" as const };
    await chatCompletionOnce({ ...translate, prompt: "коротко" });
    expect(body(0).max_tokens).toBe(2048);
    await chatCompletionOnce({ ...translate, prompt: "с".repeat(10_000) });
    expect(body(1).max_tokens).toBe(6024);
    await chatCompletionOnce({ ...translate, prompt: "с".repeat(60_000) });
    expect(body(2).max_tokens).toBe(16384);
  });

  it("reserves Cyrillic prompts at the reader rate without changing measured usage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply()),
    );
    await chatCompletionOnce({ ...data, system: "", prompt: "слов".repeat(30) });
    await vi.waitFor(() => expect(attempts[0]).toMatchObject({ reservedInput: 56, input: 120 }));
  });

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
      reservedInput: 24,
      reservedOutput: 2500,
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
    // tariffInventory imports every provider module cold: about 2.5 s alone, over the default 5 s
    // when the whole suite loads the machine.
  }, 20_000);
});
describe("server-funded budget checks", () => {
  it("skips a blocked provider before sending and uses the free fallback", async () => {
    vi.stubEnv("AI_BUDGET_DEEPRELAY_WEEKLY_OUTPUT_TOKENS", "12500000");
    vi.stubEnv("NVIDIA_TIER2_MODEL", model);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const admit = vi.fn(async () => ({
      allowed: false as const,
      oversized: false,
      scope: "account" as const,
      direction: "output" as const,
      retryAt: "2026-12-21T00:00:00Z",
    }));
    setServerServices({
      aiUsage: {
        record: vi.fn(),
        since: async () => [],
        recordAttempt: async (a) => {
          attempts.push(a);
        },
        budget: { admit, correct: vi.fn(), status: vi.fn(), outputToday: vi.fn() },
      },
    });
    const fetch = vi.fn(async () => reply());
    vi.stubGlobal("fetch", fetch);
    expect((await chatCompletionOnce({ ...data, provider: "" })).ok).toBe(true);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    expect(admit).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(attempts[0]).toMatchObject({ provider: "nvidia", outputFactor: 0 });
  });
  it.each([
    ["loop", true],
    ["account", undefined],
  ] as const)(
    "says whether the %s's day is used when nobody else answers",
    async (scope, spent) => {
      vi.stubEnv("AI_BUDGET_DEEPRELAY_WEEKLY_OUTPUT_TOKENS", "12500000");
      vi.stubEnv("NVIDIA_TIER2_MODEL", model);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const admit = vi.fn(async () => ({
        allowed: false as const,
        oversized: false,
        scope,
        direction: "output" as const,
        retryAt: "2026-12-21T00:00:00Z",
      }));
      setServerServices({
        aiUsage: {
          record: vi.fn(),
          since: async () => [],
          recordAttempt: async () => {},
          budget: { admit, correct: vi.fn(), status: vi.fn(), outputToday: vi.fn() },
        },
      });
      const fetch = vi.fn(async () => new Response("down", { status: 503 }));
      vi.stubGlobal("fetch", fetch);
      const r = await chatCompletionOnce(data);
      expect(r).toMatchObject({ ok: false, outage: true });
      expect("loopSpent" in r ? r.loopSpent : undefined).toBe(spent);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it("keeps pinned work retryable without a budget store and leaves caller keys alone", async () => {
    vi.stubEnv("AI_BUDGET_DEEPRELAY_WEEKLY_INPUT_TOKENS", "1000");
    const fetch = vi.fn(async () => reply());
    vi.stubGlobal("fetch", fetch);
    expect(await chatCompletionOnce(data)).toMatchObject({
      ok: false,
      outage: true,
      error: expect.stringContaining("budget storage"),
    });
    expect(fetch).not.toHaveBeenCalled();
    expect((await chatCompletionOnce({ ...data, apiKey: "synthetic-external" })).ok).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("settles the admitted ID even for unusable billed responses", async () => {
    vi.stubEnv("AI_BUDGET_DEEPRELAY_WEEKLY_OUTPUT_TOKENS", "12500000");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const admit = vi.fn(async (_policy: unknown, a: { id: string }) => ({
      allowed: true as const,
      sentAt: "2026-12-16T00:00:00Z",
      id: a.id,
    }));
    setServerServices({
      aiUsage: {
        record: vi.fn(),
        since: async () => [],
        recordAttempt: async (a) => {
          attempts.push(a);
        },
        budget: { admit, correct: vi.fn(), status: vi.fn(), outputToday: vi.fn() },
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply("bad")),
    );
    expect((await chatCompletionOnce(data)).ok).toBe(false);
    expect(attempts[0]).toMatchObject({
      id: admit.mock.calls[0]![1].id,
      outcome: "unusable",
      output: 10,
      outputFactor: 12,
    });
  });
});
it("reports the sole provider on direct text and JSON successes", async () => {
  vi.stubEnv("NVIDIA_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => reply()),
  );
  for (const json of [true, false]) {
    expect(await chatCompletionOnce({ ...data, json, provider: "" })).toMatchObject({
      ok: true,
      provider: "deeprelay",
      model,
    });
  }
});
it("blocks an undefined account locally without sending and allows free fallback", async () => {
  vi.stubEnv("DEEPRELAY_BUDGET_ACCOUNT", "missing_xyz");
  const fetch = vi.fn(async () => reply());
  vi.stubGlobal("fetch", fetch);
  expect(await chatCompletionOnce(data)).toMatchObject({
    ok: false,
    error: expect.stringContaining("budget configuration"),
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(await chatCompletionOnce({ ...data, provider: "" })).toMatchObject({
    ok: true,
    provider: "nvidia",
  });
  expect(fetch).toHaveBeenCalledOnce();
});
