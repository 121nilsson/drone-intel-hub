import {
  MIN_MEASURED_SHARE,
  latencyComparison,
  type LatencyComparison,
  type AttemptTotals,
  type TimingSample,
  type quotaCost,
} from "@/entities/ops/route-performance";
import type { VerificationCheck, VerificationState } from "./types";
import { stateWithoutHolds } from "./verification-held";
import { wilson } from "./wilson";

/**
 * What each configured extraction model produced that the deterministic checks could verify, and
 * what it cost per verified claim. It is the evidence the model-route loop acts on, and nothing
 * else is: the measure is the deterministic verdict (`verification.state`), never an analyst's
 * review and never the audit seed set.
 *
 * New claims carry the provider, sent model and tier of the producing attempt.
 * Legacy inference uses the final model and the number of readers when unambiguous.
 * A claim with no `model` is "unknown", never guessed. A model that is no candidate of the tier
 * (a model that was configured before) and a model two candidates share are counted apart.
 */

export const YIELD_WINDOW_DAYS = 30;
/** Verdict-carrying claims each side needs before a choice between two pairs is made. */
export const MIN_VERDICT_CLAIMS = 200;
/** The challenger's verified-rate lower bound may sit this far under the incumbent's rate. */
export const RATE_TOLERANCE = 0.01;
/** A challenger must cost at least this much less per verified claim ... */
export const MIN_SAVING = 0.15;
/** ... or cost within this much of the incumbent and be clearly better. */
export const EQUAL_COST_BAND = 0.05;
/** A route is taken back when its pair's verified rate falls this far under the replaced pair's. */
export const WITHDRAW_DROP = 0.03;
/** Claims produced since a route began that the recheck needs before it judges the route. */
export const MIN_RECHECK_CLAIMS = 200;

export type YieldTier = "tier1" | "tier2";

export interface ModelPair {
  provider: string;
  model: string;
}

/** A pair with the verified rate recorded for it when a route replaced it. */
export interface RoutedPair extends ModelPair {
  rate: number | null;
  n: number;
}

export interface CostPerVerified {
  value: number;
  unit: "usd" | "tokens" | "quota";
}

/** The numbers a choice rested on, for one pair. */
export interface EvidenceSummary extends ModelPair {
  n: number;
  rate: number | null;
  lower: number;
  upper: number;
  cost: CostPerVerified | null;
  quota?: NonNullable<ReturnType<typeof quotaCost>>;
  totals?: AttemptTotals;
}

export interface ModelRouteBasis {
  windowDays: number;
  /** Comparable cost permits a quality or latency win. */
  rule: "cheaper" | "better" | "faster";
  comparison?: LatencyComparison;
  priorOrder?: ModelPair[];
  challenger: EvidenceSummary;
  incumbent: EvidenceSummary;
}

export interface YieldClaim {
  producer?: (ModelPair & { tier: YieldTier }) | null | undefined;
  model?: string | undefined;
  models?: readonly string[] | undefined;
  verification?:
    | { state: VerificationState; at: string; checks?: readonly VerificationCheck[] | undefined }
    | undefined;
}

export interface SpendRow {
  day: string;
  purpose: string;
  provider: string;
  model: string;
  input: number;
  output: number;
}

/** USD per million tokens, keyed by `model` or `provider:model` (AI_PRICES). */
export type PriceTable = Readonly<Record<string, { input: number; output: number }>>;

export interface PairEvidence extends EvidenceSummary {
  timings?: TimingSample[];
  tier: YieldTier;
  verified: number;
  uncertain: number;
  rejected: number;
  tokens: number;
  /** USD for the pair's extraction calls in the window; null when the model has no price. */
  costUsd: number | null;
}

export interface Attribution {
  /** Verdict-carrying claims credited to a candidate of the tier. */
  attributed: number;
  inferred?: number;
  /** Claims with a verdict and no model: unknown, never guessed. */
  unknown: number;
  /** Claims of the other tier's shape (tier 1 reads one model, tier 2 several). */
  otherTier: number;
  /** Claims whose model is no candidate of this tier, or is shared by two of them. */
  unmatched: number;
}

export interface TierYield {
  tier: YieldTier;
  pairs: PairEvidence[];
  attribution: Attribution;
}

export { wilson };

const DAY_MS = 86_400_000;

/** UTC midnight that starts a window of `days` days ending today, as the usage table counts days. */
export const windowStartMs = (now: Date, days: number): number =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * DAY_MS;

const priceOf = (prices: PriceTable, provider: string, model: string) =>
  prices[`${provider}:${model}`] ?? prices[model];

type Credit = { kind: "pair"; model: string } | { kind: "unknown" } | { kind: "otherTier" };

/** Producer metadata takes precedence over legacy reader counts in every report. */
export function producingTier(claim: YieldClaim): YieldTier | null {
  if (claim.producer === null) return null;
  return claim.producer?.tier ?? ((claim.models?.length ?? 0) > 1 ? "tier2" : "tier1");
}

/** Which model a claim is credited to for `tier`, or why it is credited to none. */
function creditOf(tier: YieldTier, claim: YieldClaim): Credit {
  const source = producingTier(claim);
  const model = claim.producer?.model ?? claim.model;
  if (!source || !model) return { kind: "unknown" };
  if (source !== tier) return { kind: "otherTier" };
  return { kind: "pair", model };
}

export const evidenceSummary = (e: PairEvidence): EvidenceSummary => ({
  provider: e.provider,
  model: e.model,
  n: e.n,
  rate: e.rate,
  lower: e.lower,
  upper: e.upper,
  cost: e.cost,
  ...(e.quota ? { quota: e.quota } : {}),
  ...(e.totals ? { totals: e.totals } : {}),
});

/** The verdict counts of `claims` credited to each candidate of `tier`, with what was left out. */
export function countVerdicts(
  tier: YieldTier,
  claims: readonly YieldClaim[],
  candidates: readonly ModelPair[],
  sinceMs: number,
): {
  counts: Map<string, { verified: number; uncertain: number; rejected: number }>;
  attribution: Attribution;
} {
  const key = (p: ModelPair) => `${p.provider}\n${p.model}`;
  const counts = new Map<string, { verified: number; uncertain: number; rejected: number }>();
  for (const c of candidates) counts.set(key(c), { verified: 0, uncertain: 0, rejected: 0 });
  const attribution: Attribution = { attributed: 0, unknown: 0, otherTier: 0, unmatched: 0 };
  for (const claim of claims) {
    const v = claim.verification;
    const at = v ? Date.parse(v.at) : NaN;
    if (!v || !Number.isFinite(at) || at < sinceMs) continue;
    const credit = creditOf(tier, claim);
    if (credit.kind === "unknown") {
      attribution.unknown++;
      continue;
    }
    if (credit.kind === "otherTier") {
      attribution.otherTier++;
      continue;
    }
    const owners = candidates.filter(
      (c) =>
        c.model === credit.model && (!claim.producer || c.provider === claim.producer.provider),
    );
    if (owners.length !== 1) {
      attribution.unmatched++;
      continue;
    }
    // The state the code gave it: a held pass path is the verifier's ruling, not the model's doing.
    counts.get(key(owners[0]!))![stateWithoutHolds(v)]++;
    if (!claim.producer) attribution.inferred = (attribution.inferred ?? 0) + 1;
    attribution.attributed++;
  }
  return { counts, attribution };
}

/**
 * The evidence for every candidate of `tier` over the window ending `now`: verified rate with its
 * Wilson bounds and n, and tokens (USD when priced) per verified claim from the usage rows of the
 * tier's own extraction purpose. Tokens are those of calls whose reply reported them; the tokens of
 * a call that fed a claim credited elsewhere (a tier-1 read that tier 2 then refined) are in the
 * spend but not in the verified count, so cost per verified claim is an upper bound, alike for
 * every candidate of the tier.
 */
export function tierYield(args: {
  tier: YieldTier;
  claims: readonly YieldClaim[];
  candidates: readonly ModelPair[];
  usage: readonly SpendRow[];
  prices: PriceTable;
  now: Date;
  days?: number;
}): TierYield {
  const days = args.days ?? YIELD_WINDOW_DAYS;
  const start = windowStartMs(args.now, days);
  const startDay = new Date(start).toISOString().slice(0, 10);
  const { counts, attribution } = countVerdicts(args.tier, args.claims, args.candidates, start);
  const purpose = `extraction_${args.tier}`;
  const pairs = args.candidates.map((c): PairEvidence => {
    const k = counts.get(`${c.provider}\n${c.model}`)!;
    const n = k.verified + k.uncertain + k.rejected;
    const { lower, upper } = wilson(k.verified, n);
    let tokens = 0;
    let usd: number | null = null;
    const price = priceOf(args.prices, c.provider, c.model);
    for (const u of args.usage) {
      if (u.purpose !== purpose || u.provider !== c.provider || u.model !== c.model) continue;
      if (u.day < startDay) continue;
      tokens += u.input + u.output;
      if (price) usd = (usd ?? 0) + (u.input * price.input + u.output * price.output) / 1e6;
    }
    const cost: CostPerVerified | null =
      k.verified === 0 || tokens === 0
        ? null
        : usd !== null
          ? { value: usd / k.verified, unit: "usd" }
          : { value: tokens / k.verified, unit: "tokens" };
    return {
      tier: args.tier,
      provider: c.provider,
      model: c.model,
      ...k,
      n,
      rate: n ? k.verified / n : null,
      lower,
      upper,
      tokens,
      costUsd: usd,
      cost,
    };
  });
  return { tier: args.tier, pairs, attribution };
}

/**
 * Two costs on a common scale: dollars when both are priced, else tokens when both are, else
 * unknown (a price on one side only compares nothing).
 */
function comparableCosts(a: PairEvidence, b: PairEvidence): { a: number; b: number } | null {
  if ([a, b].some((p) => p.totals && p.totals.coverage < MIN_MEASURED_SHARE)) return null;
  if ((a.totals && !a.cost) || (b.totals && !b.cost)) return null;
  if (a.cost?.unit === "quota" || b.cost?.unit === "quota")
    return a.cost?.unit === "quota" && b.cost?.unit === "quota"
      ? { a: a.cost.value, b: b.cost.value }
      : null;
  if (a.costUsd !== null && b.costUsd !== null && a.verified > 0 && b.verified > 0)
    return { a: a.costUsd / a.verified, b: b.costUsd / b.verified };
  if (a.tokens > 0 && b.tokens > 0 && a.verified > 0 && b.verified > 0)
    return { a: a.tokens / a.verified, b: b.tokens / b.verified };
  return null;
}

export interface RouteDecision {
  challenger: PairEvidence;
  rule: "cheaper" | "better" | "faster";
  comparison?: LatencyComparison;
  /** The cost per verified claim of each side on the scale they were compared on. */
  cost: { challenger: number; incumbent: number };
}

/**
 * Whether any challenger replaces the incumbent. Every one of these must hold: both sides have
 * at least 200 verdict-carrying claims in the window; the challenger's verified-rate lower bound
 * is at least the incumbent's point rate minus one point; and it is cheaper per verified claim by
 * at least 15 %, or - within 5 % of the same cost - its lower bound exceeds the incumbent's upper
 * bound or it wins on comparable first-attempt timings.
 */
export function decideRoute(
  incumbent: PairEvidence,
  challengers: readonly PairEvidence[],
): RouteDecision | null {
  if (incumbent.n < MIN_VERDICT_CLAIMS || incumbent.rate === null) return null;
  let best: RouteDecision | null = null;
  // Rank challengers by relative savings so a raw count cannot outrank a dollar value by scale.
  let bestRatio = Infinity;
  for (const c of challengers) {
    if (c.provider === incumbent.provider && c.model === incumbent.model) continue;
    if (c.n < MIN_VERDICT_CLAIMS) continue;
    if (c.lower < incumbent.rate - RATE_TOLERANCE) continue;
    const cost = comparableCosts(c, incumbent);
    if (!cost) continue;
    const comparable =
      Math.abs(cost.a - cost.b) <= EQUAL_COST_BAND * cost.b + Number.EPSILON * cost.b;
    const comparison =
      comparable && incumbent.timings && c.timings
        ? latencyComparison(incumbent.timings, c.timings)
        : null;
    const rule =
      cost.b > 0 && cost.a <= cost.b * (1 - MIN_SAVING)
        ? "cheaper"
        : comparable && c.lower > incumbent.upper
          ? "better"
          : comparison?.faster
            ? "faster"
            : null;
    if (!rule) continue;
    const ratio = cost.b === 0 ? 1 : cost.a / cost.b;
    if (
      !best ||
      ratio < bestRatio ||
      (ratio === bestRatio &&
        comparison?.faster &&
        comparison.candidate.p50 < (best.comparison?.candidate.p50 ?? Infinity))
    ) {
      bestRatio = ratio;
      best = {
        challenger: c,
        rule,
        ...(comparison ? { comparison } : {}),
        cost: { challenger: cost.a, incumbent: cost.b },
      };
    }
  }
  return best;
}

/**
 * Whether a route has to go: its pair left the configured chain, or after at least 200 claims
 * produced since it began its verified rate sits more than 3 points under the rate recorded for
 * the pair it replaced. The recorded rate is the loop's own measurement, not a person's.
 */
export function routeWithdrawal(args: {
  inChain: boolean;
  recordedRate: number | null;
  sinceStart: { n: number; rate: number | null };
}): string | null {
  if (!args.inChain) return "its pair is no longer in the configured chain";
  const { recordedRate, sinceStart } = args;
  if (
    recordedRate !== null &&
    sinceStart.rate !== null &&
    sinceStart.n >= MIN_RECHECK_CLAIMS &&
    sinceStart.rate < recordedRate - WITHDRAW_DROP
  )
    return `verified rate ${pct(sinceStart.rate)} over ${sinceStart.n} claims since it began, more than 3 points under the ${pct(recordedRate)} recorded for the pair it replaced`;
  return null;
}

export const pct = (r: number) => `${(r * 100).toFixed(1)} %`;

/** One line of numbers for a rationale or the panel. */
export function describeEvidence(e: EvidenceSummary): string {
  const cost = e.cost
    ? e.cost.unit === "quota"
      ? (e.cost.value * 100).toPrecision(4) + "% of a week"
      : e.cost.unit === "usd"
        ? `$${e.cost.value.toFixed(4)}`
        : `${Math.round(e.cost.value)} tokens`
    : "cost unknown";
  return `${e.provider}/${e.model}: ${e.rate === null ? "no verdicts" : pct(e.rate)} verified (n=${e.n}, 95 % ${pct(e.lower)}-${pct(e.upper)}), ${cost} per verified claim`;
}
