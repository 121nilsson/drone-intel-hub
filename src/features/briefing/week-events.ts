import type { Drone, ReportedEvent, ReportedEventKind } from "@/entities/drone/types";
import { eventTime, independentOutlets } from "@/entities/drone/reported-events";
import { incidentDay } from "@/entities/incident/build";
import {
  UNPLACED_REASONS,
  isIncidentKind,
  type Incident,
  type UnplacedReason,
} from "@/entities/incident/types";
import type { IncidentOverview } from "@/shared/contracts/incidents";

/** The events the Briefing lists, and how the week compares with the one before. Pure. */

const DAY_MS = 86_400_000;
const isoDay = (at: number) => new Date(at).toISOString().slice(0, 10);

export interface EventRow {
  key: string;
  kind: ReportedEventKind;
  systems: { id: string; name: string }[];
  /** A strike, shootdown, sighting or capture opens on the Events page. */
  incident?: Incident;
  event?: ReportedEvent;
  /** ISO day, month or year as far as a report states it. */
  date: string | undefined;
  day: string;
  outlets: number;
}

export interface EventRows {
  /** Those of this week first, then the ones a report of this week only looks back on. */
  rows: EventRow[];
  /** How many of the rows are of this week. */
  thisWeek: number;
  /** Dated after today: a planned delivery is not something that happened. */
  ahead: number;
}

const byWeight = (a: EventRow, b: EventRow) =>
  b.outlets - a.outlets || b.day.localeCompare(a.day) || a.key.localeCompare(b.key);

/**
 * What the week's reports say happened. Strikes, shootdowns, sightings and captures come from the
 * computed incidents, where two systems in one strike are one event; the other kinds stand under
 * their system. Without the incidents (they could not be loaded) the events filed under systems
 * stand in for them, and the panel says that the rest is missing.
 */
export function eventRows(
  filed: readonly { drone: Drone; event: ReportedEvent }[],
  incidents: readonly Incident[] | undefined,
  now: number,
): EventRows {
  const all: EventRow[] = [];
  for (const i of incidents ?? [])
    all.push({
      key: i.id,
      kind: i.kind,
      systems: i.systems.map(({ id, name }) => ({ id, name })),
      incident: i,
      date: i.date,
      day: incidentDay(i),
      outlets: i.outlets,
    });
  for (const { drone, event } of filed) {
    if (incidents && isIncidentKind(event.kind)) continue;
    all.push({
      key: `${drone.id}-${event.id}`,
      kind: event.kind,
      systems: [{ id: drone.id, name: drone.name }],
      event,
      date: event.date,
      day: eventTime(event),
      outlets: independentOutlets(event),
    });
  }
  const today = isoDay(now);
  const from = isoDay(now - 7 * DAY_MS);
  const past = all.filter((r) => r.day <= today);
  // "December 2026" covers this week as well as any day in it.
  const thisWeek = (r: EventRow) =>
    !r.date || r.day >= from || from.startsWith(r.date) || today.startsWith(r.date);
  const week = past.filter(thisWeek).sort(byWeight);
  return {
    thisWeek: week.length,
    rows: [...week, ...past.filter((r) => !thisWeek(r)).sort(byWeight)],
    ahead: all.length - past.length,
  };
}

/** Why the events that are not on the map are not, most common first. */
export function unplacedReasons(
  incidents: readonly Incident[],
): { reason: UnplacedReason; count: number }[] {
  return UNPLACED_REASONS.map((reason) => ({
    reason,
    count: incidents.filter((i) => !i.place && (i.unplaced ?? "no_place") === reason).length,
  }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);
}

export type EventComparison = { before: number } | { unread: number };

/**
 * The incidents of the week before, or how many days of the two weeks were not read for events: a
 * count from such days says how much was read, not how much happened, so no comparison is made.
 * A week here is the period the server answers for: today and the seven days before it.
 */
export function incidentsBefore(
  overview: Pick<IncidentOverview, "incidents" | "unreadDays">,
  now: number,
): EventComparison {
  const start = isoDay(now - 7 * DAY_MS);
  const from = isoDay(now - 15 * DAY_MS);
  const unread = overview.unreadDays.filter((d) => d >= from).length;
  if (unread) return { unread };
  return {
    before: overview.incidents.filter((i) => {
      const day = incidentDay(i);
      return day >= from && day < start;
    }).length,
  };
}
