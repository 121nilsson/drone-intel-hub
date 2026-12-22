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
 * Stored event dates brought up to today's reading of the reports' wording: one an earlier reading
 * missed ("Dec. 9" gave none) is filled, and one it got wrong ("December 5 to 11" gave the 5th) is
 * corrected, or taken off where the wording states no single date. Part of the catalogue repair
 * (repair.ts), with its way back. Pure.
 *
 * An event can then turn out to be one the entry already holds: the two become one event with both
 * reports, as they would have when the second was read.
 */

type EventsOf = Pick<Drone, "reportedEvents" | "undatedReports">;

/** One event whose date the repair changed, and the events as they were: more than one when they became one. */
export interface DatedEvent {
  /** The event as it now is, and its date; none where the wording gives none. */
  id: string;
  date?: string;
  was: ReportedEvent[];
}

/**
 * The date an event should have by its reports, where that is not the one stored; `null` when it
 * should have none. Undefined leaves the event as it is. Every report has to give the same: undated
 * events were joined by the day of their reports alone, so one that says "Monday" beside one that
 * says "Dec. 1" may tell of something else, and a stored date one report still gives is not wrong.
 */
function newDate(e: ReportedEvent, drone: EventsOf): string | null | undefined {
  // A date with no wording beside it did not come from one, and is not this rule's to judge.
  if (dateTakenBack(drone, e) || !e.sources.length || (e.date && e.sources.some((s) => !s.wording)))
    return undefined;
  const dates = new Set(e.sources.map((s) => resolveEventDate(s.wording, s.publishedAt)));
  if (dates.size !== 1) return undefined;
  const [date] = dates;
  return date === e.date ? undefined : (date ?? null);
}

function dateSet(e: ReportedEvent, date: string | null): ReportedEvent {
  const { date: _was, ...rest } = e;
  void _was;
  return date ? { ...rest, date } : rest;
}

/** The events with their dates as read today, and what was changed. Undefined: nothing to do. */
export function withDatesReread(
  drone: EventsOf,
): { events: ReportedEvent[]; dated: DatedEvent[] } | undefined {
  const rows: Array<{ event: ReportedEvent; was: ReportedEvent[]; changed: boolean }> = [];
  for (const e of drone.reportedEvents ?? []) {
    const date = newDate(e, drone);
    const changed = date !== undefined;
    const event = changed ? dateSet(e, date) : e;
    // Joined only by a date set here. Two events stored apart with one date stay apart.
    const hit = event.date
      ? rows.find(
          (r) =>
            (changed || r.changed) &&
            !(e.date && r.was.some((w) => w.date === e.date)) &&
            sameEvent(r.event, event),
        )
      : undefined;
    if (!hit) {
      rows.push({ event, was: [e], changed });
      continue;
    }
    hit.event = { ...hit.event, sources: joinSources(hit.event.sources, event.sources) };
    if (!hit.event.dateLabel && event.dateLabel) hit.event.dateLabel = event.dateLabel;
    hit.was.push(e);
    hit.changed = true;
  }
  const dated = rows.flatMap((r) =>
    r.changed
      ? [{ id: r.event.id, ...(r.event.date ? { date: r.event.date } : {}), was: r.was }]
      : [],
  );
  return dated.length ? { events: rows.map((r) => r.event), dated } : undefined;
}

/** The change in words: "“Dec. 9”: no date → 2026-12-09". */
export function changedDate({ date, was }: DatedEvent): string {
  const from = was.find((e) => e.date !== date);
  const wording = from?.dateLabel ?? from?.sources[0]?.wording ?? "";
  return `“${wording}”: ${from?.date ?? "no date"} → ${date ?? "no date"}`;
}

/**
 * One event put back as it was, as an analyst's call: the reports of the events whose date was
 * changed are marked on the entry with the date they had, so neither the repair nor a re-read of
 * the post changes it again.
 * A report filed on it since stays on it, and one taken away since does not come back. Undefined
 * when the event is gone or no longer has that date, or was put back already.
 */
export function withDatePutBack(drone: Drone, dated: DatedEvent, at: string): Drone | undefined {
  const events = drone.reportedEvents ?? [];
  const changed = dated.was.filter((e) => e.date !== dated.date);
  // Each report's date before the change, by what was read.
  const readings = new Map(
    changed.flatMap((e) => e.sources.map((s) => [dateReadingKey(e, s), e.date] as const)),
  );
  const taken = new Set((drone.undatedReports ?? []).map((r) => r.key));
  if ([...readings.keys()].every((k) => taken.has(k))) return undefined;
  // By its reports where the id is gone: putting back an earlier run's event gave it a new one.
  const now =
    events.find((e) => e.id === dated.id && e.date === dated.date) ??
    events.find((e) =>
      changed.some(
        (w) =>
          sameEvent(e, dateSet(w, dated.date ?? null)) &&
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
    // Filed here for the changed date: they stay with the event that had it, or are one of their own.
    const host = back.find((e) => e.date === dated.date);
    if (host) host.sources = [...host.sources, ...later];
    else back.push({ ...now, id: crypto.randomUUID(), sources: later });
  }
  return {
    ...drone,
    reportedEvents: events.flatMap((e) => (e === now ? back : [e])),
    undatedReports: [
      ...(drone.undatedReports ?? []).filter((r) => !readings.has(r.key)),
      ...[...readings].map(([key, date]) => ({
        key,
        ...(date ? { date } : {}),
        by: "analyst" as const,
        at,
      })),
    ],
    updatedAt: at,
  };
}
