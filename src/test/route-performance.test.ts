import { countVerdicts } from "@/entities/drone/model-yield";
import { afterEach, expect, it, vi } from "vitest";
import { latencyComparison, quotaCost, type TimingSample } from "@/entities/ops/route-performance";
import { automaticCandidate } from "@/shared/infra/ai-budget.server";
import { orderChain } from "@/shared/infra/model-route-order";
import type { AIProvider } from "@/shared/infra/ai-providers";

afterEach(() => vi.unstubAllEnvs());

it("uses the scarcer direction after aggregation, rejecting missing usage", () => {
  const quota = { input: 125000000, output: 12500000 };
  const usage = { weightedInput: 1000000, weightedOutput: 200000, sent: 200, unknown: 0 };
  expect(quotaCost(usage, quota, 100)).toEqual({
    input: 0.008,
    output: 0.016,
    binding: "output",
    perVerified: 0.00016,
  });
  expect(quotaCost({ ...usage, unknown: 1 }, quota, 100)).toBeNull();
  expect(quotaCost(usage, quota, 0)).toBeNull();
});

const cell = (
  n: number,
  durationMs: number,
  band: TimingSample["band"] = "≤1k",
  outcome = "success",
): TimingSample[] => Array.from({ length: n }, () => ({ band, durationMs, outcome }));
it("weights distributions by incumbent traffic and requires coverage", () => {
  const a = [...cell(80, 120000), ...cell(20, 180000, ">15k")];
  const b = [...cell(10, 30000), ...cell(90, 160000, ">15k")];
  expect(latencyComparison(a, b)).toMatchObject({
    faster: true,
    candidate: { p50: 30000, p95: 160000 },
  });
  expect(latencyComparison(a, cell(100, 30000))).toBeNull();
  expect(latencyComparison(a, b.slice(1))).toBeNull();
  expect(latencyComparison(a, [...b, ...cell(1, 100, "≤1k", "timeout")])?.faster).toBe(false);
  expect(latencyComparison(a, [...cell(80, 30000), ...cell(20, 200000, ">15k")])?.faster).toBe(
    false,
  );
});

it("checks each provider and both factors on automatic choices only", () => {
  const pair = { provider: "testpaid", model: "same" };
  vi.stubEnv("AI_BUDGET_TESTPAID_WEEKLY_INPUT_TOKENS", "125000000");
  vi.stubEnv("AI_BUDGET_TESTFREE_TYPE", "free");
  vi.stubEnv("TESTPAID_MODEL_MULTIPLIERS", '{"same":{"input":1}}');
  expect(automaticCandidate(pair)).toBe(false);
  expect(automaticCandidate({ ...pair, provider: "testfree" })).toBe(true);
  const providers = ["testfirst", "testpaid", "testfree"].map(
    (name) => ({ name, defaultModel: "same" }) as AIProvider,
  );
  const order = (explore: boolean) =>
    orderChain({
      tier: "tier1",
      providers,
      route: pair,
      eligible: automaticCandidate,
      explore,
    }).providers.map((p) => p.name);
  expect(order(false)).toEqual(["testfirst", "testpaid", "testfree"]);
  expect(order(true)).toEqual(["testfree", "testfirst", "testpaid"]);
  for (const factor of [1, 12]) {
    vi.stubEnv("TESTPAID_MODEL_MULTIPLIERS", JSON.stringify({ same: factor }));
    expect(order(false)[0]).toBe("testpaid");
  }
  vi.stubEnv("TESTPAID_MODEL_MULTIPLIERS", "{}");
  expect(order(false)[0]).toBe("testfirst");
});
it("credits the exact producing route when providers share a model ID", () => {
  const pairs = [
    { provider: "a", model: "m" },
    { provider: "b", model: "m" },
  ];
  const base = {
    model: "m",
    verification: { at: "2026-12-01T00:00:00Z", state: "verified" as const },
  };
  const rows = [{ ...base, producer: { ...pairs[1]!, tier: "tier1" as const } }, base];
  const result = countVerdicts("tier1", rows, pairs, 0);
  expect(result.counts.get("b\nm")?.verified).toBe(1);
  expect(result.attribution.unmatched).toBe(1);
});
