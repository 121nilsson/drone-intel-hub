import type { FigureFilter, FigureMeasure } from "@/entities/drone/figure-filter";

/** What was typed as a bound: a number, undefined for an empty field, null for anything else. */
export function typedBound(text: string): number | undefined | null {
  const t = text.replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (!t) return undefined;
  return /^\d{1,9}(?:\.\d{1,4})?$/.test(t) ? Number(t) : null;
}

/** The filters with one bound of one measure set or taken away. */
export function withBound(
  filters: readonly FigureFilter[],
  measure: FigureMeasure,
  side: "min" | "max",
  value: number | undefined,
): FigureFilter[] {
  const now = filters.find((f) => f.measure === measure);
  const min = side === "min" ? value : now?.min;
  const max = side === "max" ? value : now?.max;
  const rest = filters.filter((f) => f.measure !== measure);
  if (min === undefined && max === undefined) return rest;
  const next: FigureFilter = {
    measure,
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  };
  return now ? filters.map((f) => (f === now ? next : f)) : [...rest, next];
}
