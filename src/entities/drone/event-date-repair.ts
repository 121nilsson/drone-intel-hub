import {
  dateReadingKey,
  dateTakenBack,
  joinSources,
  resolveEventDate,
  sameEvent,
  sourceKey,
} from "./reported-events";
import type { Drone, ReportedEvent } from "./types";

/**
 * Dates for stored events whose report states one that an earlier reading of the wording missed
 * ("Dec. 9" gave none). Part of the catalogue repair (repair.ts), with its way back. Pure.
 *
 * Only a missing date is filled, never a stored one changed. An event dated this way can turn out
 * to be one the entry already holds: the two become one event with both reports, as they would
 * have when the second was read.
 */

type EventsOf = Pick<Drone, "reportedEvents" | "undatedReports">;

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
function missingDate(e: ReportedEvent, drone: EventsOf): string | undefined {
  if (e.date || dateTakenBack(drone, e)) return undefined;
  const dates = new Set(e.sources.map((s) => resolveEventDate(s.wording, s.publishedAt)));
  return dates.size === 1 ? [...dates][0] : undefined;
}

/** The events with their missing dates filled, and what was changed. Undefined: nothing to do. */
export function withMissingDates(
  drone: EventsOf,
): { events: ReportedEvent[]; dated: DatedEvent[] } | undefined {
  const rows: Array<{ event: ReportedEvent; was: ReportedEvent[]; changed: boolean }> = [];
  for (const e of drone.reportedEvents ?? []) {
    const date = missingDate(e, drone);
    const event = date ? { ...e, date } : e;
    // Two events that had a date and were stored apart stay apart.
    const hit = rows.find(
      (r) =>
        (date || r.changed) && !(e.date && r.was.some((w) => w.date)) && sameEvent(r.event, event),
    );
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
 * One dated event put back as it was, as an analyst's call: the reports of the events that had no
 * date are marked on the entry, so neither the repair nor a re-read of the post dates them again.
 * A report filed on it since stays on it, and one taken away since does not come back. Undefined
 * when the event is gone or no longer has that date, or was put back already.
 */
export function withoutFilledDate(drone: Drone, dated: DatedEvent, at: string): Drone | undefined {
  const events = drone.reportedEvents ?? [];
  const filled = dated.was.filter((e) => !e.date);
  const readings = new Set(filled.flatMap((e) => e.sources.map((s) => dateReadingKey(e, s))));
  const taken = new Set((drone.undatedReports ?? []).map((r) => r.key));
  if ([...readings].every((k) => taken.has(k))) return undefined;
  // By its reports where the id is gone: putting back an earlier run's event gave it a new one.
  const now =
    events.find((e) => e.id === dated.id && e.date === dated.date) ??
    events.find((e) =>
      filled.some(
        (w) =>
          sameEvent(e, { ...w, date: dated.date }) &&
          w.sources.some((s) => e.sources.some((o) => sourceKey(o) === sourceKey(s))),
      ),
    );
  if (!now) return undefined;
  const held = new Set(now.sources.map(sourceKey));
  const known = new Set(dated.was.flatMap((e) => e.sources.map(sourceKey)));
  const later = now.sources.filter((s) => !known.has(sourceKey(s)));
  const back = dated.was.flatMap((e): ReportedEvent[] => {
    // Put back by another run's undo already.
    if (events.some((o) => o !== now && o.id === e.id)) return [];
    const sources = e.sources.filter((s) => held.has(sourceKey(s)));
    return sources.length ? [{ ...e, sources }] : [];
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
    undatedReports: [
      ...(drone.undatedReports ?? []).filter((r) => !readings.has(r.key)),
      ...[...readings].map((key) => ({ key, by: "analyst" as const, at })),
    ],
    updatedAt: at,
  };
}
