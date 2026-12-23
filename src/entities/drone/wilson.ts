/**
 * The Wilson score interval for `successes` of `n` at 95 %. The one two-sided bound for a rate:
 * the model-yield comparison and the outlet accuracy record both read it (the audit's
 * Clopper-Pearson is one-sided and about errors, so it is not this).
 */
export function wilson(successes: number, n: number, z = 1.96): { lower: number; upper: number } {
  if (n <= 0) return { lower: 0, upper: 1 };
  const p = successes / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { lower: Math.max(0, centre - half), upper: Math.min(1, centre + half) };
}

/** What a score was counted from: right, wrong and missed. */
export interface ScoreCounts {
  tp: number;
  fp: number;
  fn: number;
}

/**
 * An F1 with its 95 % bound and the number of cases behind it. F1 is no share of anything, so it
 * has no Wilson bound of its own; the share of cases read right, tp / (tp + fp + fn), has one, and
 * F1 is 2s / (1 + s) of it, which only rises with s. Undefined without a case. Figures from one
 * report are not independent, so the true bound is somewhat wider.
 */
export function f1Bound({
  tp,
  fp,
  fn,
}: ScoreCounts): { f1: number; lower: number; upper: number; cases: number } | undefined {
  const cases = tp + fp + fn;
  if (cases <= 0) return undefined;
  const of = (s: number) => (2 * s) / (1 + s);
  const { lower, upper } = wilson(tp, cases);
  return { f1: of(tp / cases), lower: of(lower), upper: of(upper), cases };
}
