import type { RouteCandidateRow, RouteTierRow } from "@/shared/contracts/model-route-report";

/** How the model choice panel reads the route report. Pure. */

/** Under this many verdicts a verified rate is shown with its range and called too few to tell. */
export const TOO_FEW = 20;

/** The upper end of the verified-rate axis: the widest range rounded up to a tenth, at least 50%. */
export function rateAxisMax(tiers: readonly RouteTierRow[]): number {
  const top = Math.max(
    0.5,
    ...tiers.flatMap((t) => t.candidates.filter((c) => c.rate !== null).map((c) => c.upper)),
  );
  // Rounded first, so 0.7 stays 0.7 rather than 0.7000000000000001 rounding up to 0.8.
  return Math.min(1, Math.ceil(Math.round(top * 1000) / 100) / 10);
}

/** Cost per verified claim as a figure and what it is measured in. */
export function costText(c: RouteCandidateRow["cost"]): { value: string; unit: string } | null {
  if (c === null) return null;
  if (c.unit === "quota") return { value: `${(c.value * 100).toPrecision(3)}%`, unit: "of a week" };
  if (c.unit === "usd") return { value: `$${c.value.toFixed(4)}`, unit: "per claim" };
  return { value: Math.round(c.value).toLocaleString("en"), unit: "tokens" };
}

/** "configured" reads as how the first choice was made; a stored choice keeps its own words. */
export function whyText(why: string): string {
  return why === "configured" ? "First choice as configured" : `First choice, ${why}`;
}
