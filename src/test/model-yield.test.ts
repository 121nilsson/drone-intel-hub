import { describe, expect, it } from "vitest";
import {
  countVerdicts,
  decideRoute,
  routeWithdrawal,
  tierYield,
  wilson,
  type ModelPair,
  type PairEvidence,
  type YieldClaim,
} from "@/entities/drone/model-yield";

const NOW = new Date("2026-12-11T12:00:00Z");
const NVIDIA: ModelPair = { provider: "nvidia", model: "nvidia/big" };
const GROQ: ModelPair = { provider: "groq", model: "openai/small" };
const at = "2026-12-01T00:00:00Z";

function claims(
  model: string | undefined,
  states: { verified: number; uncertain?: number; rejected?: number },
  extra: Partial<YieldClaim> = {},
): YieldClaim[] {
  const out: YieldClaim[] = [];
  for (const [state, n] of Object.entries({ uncertain: 0, rejected: 0, ...states }))
    for (let i = 0; i < n; i++)
      out.push({
        ...(model ? { model } : {}),
        verification: { state: state as "verified", at },
        ...extra,
      });
  return out;
}

const usage = (provider: string, model: string, tokens: number, purpose = "extraction_tier1") => ({
  day: "2026-12-05",
  purpose,
  provider,
  model,
  input: tokens,
  output: 0,
});

/** Evidence with n claims, `verified` of them verified, at a flat cost per verified claim. */
function evidence(p: ModelPair, n: number, verified: number, perVerified: number): PairEvidence {
  const { lower, upper } = wilson(verified, n);
  return {
    tier: "tier1",
    ...p,
    verified,
    uncertain: n - verified,
    rejected: 0,
    n,
    rate: n ? verified / n : null,
    lower,
    upper,
    tokens: perVerified * verified,
    costUsd: null,
    cost: verified ? { value: perVerified, unit: "tokens" } : null,
  };
}

describe("wilson", () => {
  it("brackets the point rate and narrows with n", () => {
    const small = wilson(7, 10);
    const large = wilson(700, 1000);
    expect(small.lower).toBeLessThan(0.7);
    expect(small.upper).toBeGreaterThan(0.7);
    expect(large.upper - large.lower).toBeLessThan(small.upper - small.lower);
    expect(wilson(0, 0)).toEqual({ lower: 0, upper: 1 });
    expect(wilson(100, 100).upper).toBeCloseTo(1, 10);
  });
});

describe("attribution", () => {
  it("credits one-model claims to tier 1 and escalated claims to tier 2's model", () => {
    const all = [
      ...claims(NVIDIA.model, { verified: 3 }),
      ...claims(GROQ.model, { verified: 2, rejected: 1 }, { models: [NVIDIA.model, GROQ.model] }),
    ];
    const t1 = countVerdicts("tier1", all, [NVIDIA, GROQ], 0);
    expect(t1.counts.get("nvidia\nnvidia/big")?.verified).toBe(3);
    expect(t1.attribution).toMatchObject({ attributed: 3, otherTier: 3, unknown: 0 });
    const t2 = countVerdicts("tier2", all, [NVIDIA, GROQ], 0);
    expect(t2.counts.get("groq\nopenai/small")).toEqual({ verified: 2, uncertain: 0, rejected: 1 });
    expect(t2.attribution.attributed).toBe(3);
  });

  it("never guesses a claim with no model, and counts a stranger apart", () => {
    const all = [
      ...claims(undefined, { verified: 4 }),
      ...claims("retired/model", { verified: 2 }),
    ];
    const r = countVerdicts("tier1", all, [NVIDIA, GROQ], 0);
    expect(r.attribution).toEqual({ attributed: 0, unknown: 4, otherTier: 0, unmatched: 2 });
  });

  it("leaves out a claim with no verdict and one outside the window", () => {
    const old: YieldClaim = {
      model: NVIDIA.model,
      verification: { state: "verified", at: "2026-01-01T00:00:00Z" },
    };
    const r = tierYield({
      tier: "tier1",
      claims: [{ model: NVIDIA.model }, old],
      candidates: [NVIDIA, GROQ],
      usage: [],
      prices: {},
      now: NOW,
    });
    expect(r.pairs[0]!.n).toBe(0);
    expect(r.pairs[0]!.rate).toBeNull();
  });

  it("does not credit a model two candidates share", () => {
    const twin: ModelPair = { provider: "groq", model: NVIDIA.model };
    const r = countVerdicts("tier1", claims(NVIDIA.model, { verified: 2 }), [NVIDIA, twin], 0);
    expect(r.attribution.unmatched).toBe(2);
    expect(r.attribution.attributed).toBe(0);
  });
});

describe("cost per verified claim", () => {
  it("uses tokens of the pair's own extraction purpose, and USD when priced", () => {
    const all = [...claims(NVIDIA.model, { verified: 10, uncertain: 10 })];
    const y = tierYield({
      tier: "tier1",
      claims: all,
      candidates: [NVIDIA, GROQ],
      usage: [
        usage("nvidia", NVIDIA.model, 10_000),
        usage("nvidia", NVIDIA.model, 999_999, "extraction_tier2"),
        usage("nvidia", NVIDIA.model, 999_999, "entailment"),
      ],
      prices: { [NVIDIA.model]: { input: 1, output: 1 } },
      now: NOW,
    });
    const p = y.pairs[0]!;
    expect(p.tokens).toBe(10_000);
    expect(p.cost).toEqual({ value: 0.01 / 10, unit: "usd" });
    expect(y.pairs[1]!.cost).toBeNull();
  });
});

describe("the route decision", () => {
  const incumbent = evidence(NVIDIA, 400, 280, 1000); // 70 %

  it("changes nothing under 200 claims on either side", () => {
    expect(decideRoute(incumbent, [evidence(GROQ, 199, 160, 500)])).toBeNull();
    expect(
      decideRoute(evidence(NVIDIA, 199, 140, 1000), [evidence(GROQ, 400, 300, 500)]),
    ).toBeNull();
  });

  it("changes nothing when the challenger is clearly worse, however cheap", () => {
    expect(decideRoute(incumbent, [evidence(GROQ, 400, 200, 100)])).toBeNull();
    // Same point rate is not enough: its lower bound must be within a point of the incumbent's rate.
    expect(decideRoute(incumbent, [evidence(GROQ, 400, 280, 500)])).toBeNull();
  });

  it("changes when it is cheaper by 15% and not worse", () => {
    const d = decideRoute(incumbent, [evidence(GROQ, 400, 300, 800)]);
    expect(d?.rule).toBe("cheaper");
    expect(d?.challenger.model).toBe(GROQ.model);
  });

  it("does not change for a saving under 15%", () => {
    expect(decideRoute(incumbent, [evidence(GROQ, 400, 300, 860)])).toBeNull();
  });

  it("changes at equal cost only when its lower bound beats the incumbent's upper bound", () => {
    expect(decideRoute(incumbent, [evidence(GROQ, 400, 300, 1000)])).toBeNull();
    const weak = evidence(NVIDIA, 400, 200, 1000);
    expect(decideRoute(weak, [evidence(GROQ, 400, 340, 1000)])?.rule).toBe("better");
    // Clearly better but 10 % dearer: neither rule holds.
    expect(decideRoute(weak, [evidence(GROQ, 400, 340, 1100)])).toBeNull();
  });

  it("cannot compare a cost it does not have", () => {
    const unknown = { ...evidence(GROQ, 400, 300, 0), tokens: 0, cost: null };
    expect(decideRoute(incumbent, [unknown])).toBeNull();
  });
});

describe("withdrawal", () => {
  it("withdraws when the pair left the chain", () => {
    expect(
      routeWithdrawal({ inChain: false, recordedRate: 0.7, sinceStart: { n: 0, rate: null } }),
    ).toMatch(/no longer in the configured chain/);
  });

  it("withdraws on a drop of more than 3 points after 200 claims", () => {
    expect(
      routeWithdrawal({ inChain: true, recordedRate: 0.7, sinceStart: { n: 200, rate: 0.66 } }),
    ).toMatch(/more than 3 points/);
  });

  it("holds under 200 claims, or within 3 points", () => {
    expect(
      routeWithdrawal({ inChain: true, recordedRate: 0.7, sinceStart: { n: 199, rate: 0.2 } }),
    ).toBeNull();
    expect(
      routeWithdrawal({ inChain: true, recordedRate: 0.7, sinceStart: { n: 500, rate: 0.68 } }),
    ).toBeNull();
  });
});
