import {
  quotaCost,
  summarizeAttempts,
  latencyComparison,
  type RouteAttempt,
} from "@/entities/ops/route-performance";
import type { PairEvidence, PriceTable, ModelPair, YieldTier } from "@/entities/drone/model-yield";
import { tariffFor } from "../ai-tariffs.server";
import { budgetPolicy } from "../ai-budget.server";

export function attemptsFor(rows: readonly RouteAttempt[], tier: YieldTier, pair: ModelPair) {
  return rows.filter(
    (r) => r.tier === tier && r.provider === pair.provider && r.model === pair.model,
  );
}

/** Replace the legacy daily projection with metered extraction spend when available. */
export function measuredPair(
  pair: PairEvidence,
  attempts: readonly RouteAttempt[],
  prices: PriceTable,
): PairEvidence {
  const rows = attemptsFor(attempts, pair.tier, pair);
  const totals = summarizeAttempts(rows);
  const result: PairEvidence = {
    ...pair,
    totals,
    timings: rows.filter((r) => r.kind === "first"),
    tokens: totals.input + totals.output,
    costUsd: null,
    cost: null,
  };
  const tariff = tariffFor(pair.provider, pair.model);
  if (
    !pair.verified ||
    !rows.length ||
    totals.unknown ||
    rows.some((r) => r.account !== tariff.account)
  )
    return result;
  if (tariff.inputSource === "free") {
    result.cost = { unit: "quota", value: 0 };
    return result;
  }
  let policy;
  try {
    policy = budgetPolicy(pair.provider);
  } catch {
    return result;
  }
  if (policy && (policy.weekly.input !== null || policy.weekly.output !== null)) {
    const quota = quotaCost(totals, policy.weekly, pair.verified);
    if (quota) {
      result.quota = quota;
      result.cost = { unit: "quota", value: quota.perVerified };
    }
    return result;
  }
  const price = prices[pair.provider + ":" + pair.model] ?? prices[pair.model];
  if (price) result.costUsd = (totals.input * price.input + totals.output * price.output) / 1e6;
  if (result.tokens > 0)
    result.cost =
      result.costUsd === null
        ? { unit: "tokens", value: result.tokens / pair.verified }
        : { unit: "usd", value: result.costUsd / pair.verified };
  return result;
}

export function recheckLatency(
  rows: readonly RouteAttempt[],
  tier: YieldTier,
  previous: ModelPair,
  chosen: ModelPair,
  appliedAt: string,
) {
  const fresh = rows.filter((r) => r.kind === "first" && r.at > Date.parse(appliedAt));
  const comparison = latencyComparison(
    attemptsFor(fresh, tier, previous),
    attemptsFor(fresh, tier, chosen),
  );
  return comparison && !comparison.faster
    ? "fresh samples no longer show a reliable 20% median latency advantage"
    : null;
}
