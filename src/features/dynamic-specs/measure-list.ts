import type { NameOf } from "@/entities/drone/types";
import type { Measure } from "@/entities/drone/measure-summary";

export type SortKey = "label" | "systems" | "median" | "confirmed";
export interface Sort {
  key: SortKey;
  direction: "asc" | "desc";
}

/** Share of the figures that is confirmed; undefined for text, which has no figures. */
export const confirmedShare = (m: Measure): number | undefined =>
  m.span && m.span.confirmed / m.span.systems;

/** By what the measure is called, by any key filed under it, or by the systems at its ends. */
export function filterMeasures(
  rows: readonly Measure[],
  query: string,
  nameOf: NameOf = (d) => d.name,
): Measure[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((m) =>
    [
      m.label,
      m.semantic,
      m.span?.unit ?? "",
      ...[m.lowest, m.highest].flatMap((end) => (end ? [end.name, nameOf(end)] : [])),
      ...m.keys.flatMap((k) => [k.key, k.label]),
    ].some((t) => t.toLowerCase().includes(q)),
  );
}

/** Rows with nothing to sort by (text has no median) come last in both directions. */
export function sortMeasures(rows: readonly Measure[], sort: Sort): Measure[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const of = (m: Measure) =>
    sort.key === "median"
      ? m.span?.median
      : sort.key === "confirmed"
        ? confirmedShare(m)
        : m.systems;
  return [...rows].sort((a, b) => {
    if (sort.key === "label") return sign * a.label.localeCompare(b.label);
    const [x, y] = [of(a), of(b)];
    if (x === undefined || y === undefined)
      return Number(x === undefined) - Number(y === undefined);
    return sign * (x - y);
  });
}

export const nextSort = (now: Sort, key: SortKey): Sort =>
  now.key === key
    ? { key, direction: now.direction === "asc" ? "desc" : "asc" }
    : { key, direction: key === "label" ? "asc" : "desc" };
