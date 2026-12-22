import { incidentDay } from "@/entities/incident/build";
import {
  UNPLACED_REASONS,
  type Incident,
  type IncidentSystem,
  type UnplacedReason,
} from "@/entities/incident/types";
import type { EventsSearch } from "./search";

/** What the Events page lists, from the incidents of the period and the filters. Pure. */

/** Where it was: the place's country, or the one the report states when it has no place. */
export const countryOf = (i: Incident): string | undefined =>
  (i.place ? i.place.country : i.country) || undefined;

/** The element of an incident's row, so a link can bring it into view. */
export const rowId = (incidentId: string): string => `event-${incidentId}`;

export type Filters = Pick<EventsSearch, "kind" | "weapon" | "country" | "system">;

export const isFiltered = (f: Filters): boolean => !!(f.kind || f.weapon || f.country || f.system);

const passes = (i: Incident, f: Filters): boolean =>
  (!f.kind || i.kind === f.kind) &&
  (!f.weapon || i.weapons.includes(f.weapon)) &&
  (!f.country || countryOf(i) === f.country) &&
  (!f.system || i.systems.some((s) => s.id === f.system));

export const filterIncidents = (all: readonly Incident[], f: Filters): Incident[] =>
  all.filter((i) => passes(i, f));

export interface Option<T extends string = string> {
  value: T;
  n: number;
}

/**
 * How many incidents each value of a filter would leave, with the other filters in force: a choice
 * that leads to an empty list is not offered.
 */
function options<T extends string>(
  all: readonly Incident[],
  f: Filters,
  field: keyof Filters,
  valuesOf: (i: Incident) => readonly T[],
): Option<T>[] {
  const { [field]: _own, ...rest } = f;
  const n = new Map<T, number>();
  for (const i of all)
    if (passes(i, rest)) for (const v of new Set(valuesOf(i))) n.set(v, (n.get(v) ?? 0) + 1);
  return [...n]
    .map(([value, count]) => ({ value, n: count }))
    .sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
}

export function filterOptions(all: readonly Incident[], f: Filters) {
  return {
    kinds: options(all, f, "kind", (i) => [i.kind]),
    weapons: options(all, f, "weapon", (i) => i.weapons),
    countries: options(all, f, "country", (i) => {
      const c = countryOf(i);
      return c ? [c] : [];
    }),
    systems: options(all, f, "system", (i) => i.systems.map((s) => s.id)),
  };
}

export const systemNames = (all: readonly Incident[]): Map<string, string> =>
  new Map(all.flatMap((i) => i.systems.map((s: IncidentSystem) => [s.id, s.name] as const)));

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The days of a period up to the day it was computed, oldest first: the server's own window. */
export function daysOf(days: number, generatedAt: string): string[] {
  const end = Date.parse(generatedAt);
  return Array.from({ length: days + 1 }, (_, i) => isoDay(end - (days - i) * DAY));
}

/** Which of the period's days an incident counts under; one dated ahead counts under the last. */
function dayIndex(i: Incident, days: readonly string[]): number {
  const day = incidentDay(i);
  const at = days.indexOf(day);
  if (at >= 0) return at;
  return day > days.at(-1)! ? days.length - 1 : 0;
}

export function countPerDay(incidents: readonly Incident[], days: readonly string[]): number[] {
  const n = days.map(() => 0);
  for (const i of incidents) n[dayIndex(i, days)]!++;
  return n;
}

/** First and last day, both included, as positions in the period's days. */
export type DayRange = readonly [first: number, last: number];

export function inDayRange(
  incidents: readonly Incident[],
  days: readonly string[],
  range: DayRange | undefined,
): Incident[] {
  if (!range) return [...incidents];
  return incidents.filter((i) => {
    const at = dayIndex(i, days);
    return at >= range[0] && at <= range[1];
  });
}

export interface UnplacedGroup {
  reason: UnplacedReason;
  incidents: Incident[];
}

/** Those the map cannot show, by reason, the most common first. */
export function unplacedGroups(incidents: readonly Incident[]): UnplacedGroup[] {
  return UNPLACED_REASONS.map((reason) => ({
    reason,
    incidents: incidents.filter((i) => !i.place && (i.unplaced ?? "unknown") === reason),
  }))
    .filter((g) => g.incidents.length)
    .sort((a, b) => b.incidents.length - a.incidents.length);
}
