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
