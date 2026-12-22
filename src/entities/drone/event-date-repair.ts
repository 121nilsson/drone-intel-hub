import { joinSources, resolveEventDate, sameEvent, sourceKey } from "./reported-events";
import type { Drone, ReportedEvent } from "./types";

/**
 * Dates for stored events whose report states one that an earlier reading of the wording missed
 * ("Dec. 9" gave none). Part of the catalogue repair (repair.ts), with its way back. Pure.
 *
 * Only a missing date is filled, never a stored one changed. An event dated this way can turn out
 * to be one the entry already holds: the two become one event with both reports, as they would
 * have when the second was read.
 */

/** One event the repair dated, and the events as they were: more than one when they became one. */
export interface DatedEvent {
  /** The event that now holds the date. */
  id: string;
  date: string;
  was: ReportedEvent[];
}

/**
 * The date an undated event's reports state. Every one of them has to give it: undated events were
 * joined by the day of their reports alone, so one that says "Monday" beside one that says
 * "Dec. 1" may tell of something else.
 */
function missingDate(e: ReportedEvent): string | undefined {
  if (e.date || e.undated) return undefined;
  const dates = new Set(e.sources.map((s) => resolveEventDate(s.wording, s.publishedAt)));
  return dates.size === 1 ? [...dates][0] : undefined;
}

/** The events with their missing dates filled, and what was changed. Undefined: nothing to do. */
export function withMissingDates(
  events: readonly ReportedEvent[] | undefined,
): { events: ReportedEvent[]; dated: DatedEvent[] } | undefined {
  const rows: Array<{ event: ReportedEvent; was: ReportedEvent[]; changed: boolean }> = [];
  for (const e of events ?? []) {
    const date = missingDate(e);
    const event = date ? { ...e, date } : e;
    // Two events stored apart stay apart unless a date filled here is what makes them one.
    const hit = rows.find((r) => (date || r.changed) && sameEvent(r.event, event));
    if (!hit) {
      rows.push({ event, was: [e], changed: !!date });
      continue;
    }
    hit.event = { ...hit.event, sources: joinSources(hit.event.sources, event.sources) };
    if (!hit.event.dateLabel && event.dateLabel) hit.event.dateLabel = event.dateLabel;
    hit.was.push(e);
    hit.changed = true;
  }
  const dated = rows.flatMap((r) =>
    r.changed ? [{ id: r.event.id, date: r.event.date!, was: r.was }] : [],
  );
  return dated.length ? { events: rows.map((r) => r.event), dated } : undefined;
}

/**
 * One dated event put back as it was, as an analyst's call: the events that had no date are marked
 * so the repair does not date them again. A report filed on it since stays on it, and one taken
 * away since does not come back. Undefined when the event is gone or no longer has that date.
 */
export function withoutFilledDate(drone: Drone, dated: DatedEvent, at: string): Drone | undefined {
  const events = drone.reportedEvents ?? [];
  const now = events.find((e) => e.id === dated.id && e.date === dated.date);
  if (!now || !dated.was.length) return undefined;
  const held = new Set(now.sources.map(sourceKey));
  const known = new Set(dated.was.flatMap((e) => e.sources.map(sourceKey)));
  const later = now.sources.filter((s) => !known.has(sourceKey(s)));
  const back = dated.was.flatMap((e): ReportedEvent[] => {
    const sources = e.sources.filter((s) => held.has(sourceKey(s)));
    if (!sources.length) return [];
    return [{ ...e, sources, ...(e.date ? {} : { undated: { by: "analyst" as const, at } }) }];
  });
  if (later.length) {
    // Filed here for the date: they stay with the event that had it, or are one of their own.
    const host = back.find((e) => e.date === dated.date);
    if (host) host.sources = [...host.sources, ...later];
    else back.push({ ...now, id: crypto.randomUUID(), sources: later });
  }
  return {
    ...drone,
    reportedEvents: events.flatMap((e) => (e === now ? back : [e])),
    updatedAt: at,
  };
}
