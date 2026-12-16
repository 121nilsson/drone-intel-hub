import { ATTEMPT_BANDS, type AttemptBand } from "@/entities/ops/ai-metering";

export function quotaCost(
  usage: {
    weightedInput: number | null;
    weightedOutput: number | null;
    unknown: number;
    sent: number;
  },
  quota: { input: number | null; output: number | null },
  verified: number,
) {
  if (
    !verified ||
    !usage.sent ||
    usage.unknown ||
    usage.weightedInput === null ||
    usage.weightedOutput === null ||
    !quota.input ||
    !quota.output
  )
    return null;
  const input = usage.weightedInput / quota.input;
  const output = usage.weightedOutput / quota.output;
  return {
    input,
    output,
    binding: input === output ? "both" : input > output ? "input" : "output",
    perVerified: Math.max(input, output) / verified,
  };
}

/** One provider, sent model and tier. Only first attempts contribute to latency. */
export interface TimingSample {
  band: AttemptBand;
  outcome: string;
  durationMs: number;
}
function distribution(samples: readonly TimingSample[], reference: readonly TimingSample[]) {
  const points: { ms: number; weight: number }[] = [];
  let timeoutRate = 0;
  for (const band of ATTEMPT_BANDS) {
    const count = reference.filter((s) => s.band === band).length;
    if (!count) continue;
    const cell = samples.filter((s) => s.band === band);
    const completed = cell.filter((s) => s.outcome === "success");
    if (!completed.length) return null;
    const weight = count / reference.length;
    timeoutRate += (weight * cell.filter((s) => s.outcome === "timeout").length) / cell.length;
    for (const s of completed) points.push({ ms: s.durationMs, weight: weight / completed.length });
  }
  if (points.length < 100) return null;
  points.sort((a, b) => a.ms - b.ms);
  function percentile(q: number) {
    let sum = 0;
    for (const p of points) {
      sum += p.weight;
      if (sum >= q - 1e-10) return p.ms;
    }
    return points[points.length - 1]!.ms;
  }
  return { successes: points.length, p50: percentile(0.5), p95: percentile(0.95), timeoutRate };
}

export function latencyComparison(first: readonly TimingSample[], other: readonly TimingSample[]) {
  const incumbent = distribution(first, first);
  const candidate = distribution(other, first);
  if (!incumbent || !candidate) return null;
  const faster =
    incumbent.p50 > 0 &&
    candidate.p50 <= 0.8 * incumbent.p50 &&
    candidate.p95 <= incumbent.p95 &&
    candidate.timeoutRate <= incumbent.timeoutRate;
  return { incumbent, candidate, faster };
}

export interface RouteAttempt extends TimingSample {
  provider: string;
  model: string;
  account: string;
  tier: "tier1" | "tier2";
  kind: string;
  at: number;
  mismatch: boolean;
  /** At least one counter came from the dispatch estimate or remains unknown. */
  estimated?: boolean;
  input: number | null;
  output: number | null;
  weightedInput: number | null;
  weightedOutput: number | null;
}
export const MIN_MEASURED_SHARE = 0.95;
export function summarizeAttempts(rows: readonly RouteAttempt[]) {
  const sum = (field: "input" | "output" | "weightedInput" | "weightedOutput") =>
    rows.reduce((total, row) => total + (row[field] ?? 0), 0);
  const missing = (r: RouteAttempt) =>
    r.input === null || r.output === null || r.weightedInput === null || r.weightedOutput === null;
  const unknown = rows.filter(missing).length;
  const estimated = rows.filter((r) => r.estimated && !missing(r)).length;
  const measured = rows.length - unknown - estimated;
  return {
    sent: rows.length,
    unknown,
    estimated,
    measured,
    coverage: rows.length ? measured / rows.length : 0,
    mismatches: rows.filter((r) => r.mismatch).length,
    input: sum("input"),
    output: sum("output"),
    weightedInput: sum("weightedInput"),
    weightedOutput: sum("weightedOutput"),
  };
}
export type AttemptTotals = ReturnType<typeof summarizeAttempts>;
export type LatencyComparison = NonNullable<ReturnType<typeof latencyComparison>>;
