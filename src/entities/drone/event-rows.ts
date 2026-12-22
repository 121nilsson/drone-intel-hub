import { eventTime, independentOutlets, timeline } from "./reported-events";
import type { ReportedEvent, ReportedEventSource } from "./types";

/**
 * Reported events as the rows of a timeline. The reader sometimes files one sentence of a post
 * twice, as a delivery and as an event, or keeps a sentence and the start of it: the store holds
 * what was read, and the reader of the timeline sees it once. Pure.
 */
export interface EventRow {
  event: ReportedEvent;
  /** The passages behind the event, each once: the same words of the same post are one passage. */
  passages: ReportedEventSource[];
  /** How many posts the passages come from. */
  posts: number;
  /** How many independent outlets. */
  outlets: number;
}

const fold = (s: string | undefined) =>
  (s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[\s.…]+$/, "")
    .trim();

const postOf = (s: ReportedEventSource) => s.sourceId ?? s.source;

const WORD = /[\p{L}\p{N}]/u;
/** Whether a quote holds another, at whole words: "hit 10" is not a part of "hit 100". */
function holds(long: string, short: string): boolean {
  for (let i = long.indexOf(short); i >= 0; i = long.indexOf(short, i + 1))
    if (!WORD.test(long[i - 1] ?? "") && !WORD.test(long[i + short.length] ?? "")) return true;
  return false;
}

/** The same post in the same words, or in words of which one holds the other. */
function samePassage(a: ReportedEventSource, b: ReportedEventSource): boolean {
  if (postOf(a) !== postOf(b)) return false;
  const [x, y] = [fold(a.evidence), fold(b.evidence)];
  return x && y ? holds(x, y) || holds(y, x) : x === y;
}

const agree = (a: string | undefined, b: string | undefined) => !a || !b || fold(a) === fold(b);

/**
 * Whether two events can be one. A sentence may well state two ("struck Kyiv and Odesa", "the first
 * in 2028 and the last in 2030"), so a different date, place, country or kind keeps them apart, and
 * so does a different wording of a date that is not a whole day ("on Monday", "on Friday").
 * `other` is no kind of its own: it says the reader found none.
 */
const compatible = (a: ReportedEvent, b: ReportedEvent) =>
  a.date === b.date &&
  (a.date?.length === 10 || agree(a.dateLabel, b.dateLabel)) &&
  agree(a.place, b.place) &&
  agree(a.country, b.country) &&
  (a.kind === b.kind || a.kind === "other" || b.kind === "other");

/** One row for each event, newest first, with what any reading of its sentence stated. */
export function eventRows(events: readonly ReportedEvent[]): EventRow[] {
  const held: ReportedEvent[][] = [];
  for (const e of timeline(events)) {
    const same = held.find(
      (row) =>
        row.every((m) => compatible(m, e)) &&
        row.some((m) => m.sources.some((s) => e.sources.some((t) => samePassage(s, t)))),
    );
    if (same) same.push(e);
    else held.push([e]);
  }
  return held.map((row) => {
    const passages: ReportedEventSource[] = [];
    for (const s of row.flatMap((e) => e.sources)) {
      const same = passages.filter((p) => samePassage(p, s));
      if (same.some((p) => p.evidence.length >= s.evidence.length)) continue;
      // The longer passage takes the place of the first it holds; the others it holds go too.
      if (same.length) passages[passages.indexOf(same[0]!)] = s;
      else passages.push(s);
      for (const p of same.slice(1)) passages.splice(passages.indexOf(p), 1);
    }
    const place = row.find((e) => e.place)?.place;
    const country = row.find((e) => e.country)?.country;
    const dateLabel = row.find((e) => e.dateLabel)?.dateLabel;
    const event: ReportedEvent = {
      ...row[0]!,
      kind: row.find((e) => e.kind !== "other")?.kind ?? "other",
      ...(dateLabel ? { dateLabel } : {}),
      ...(place ? { place } : {}),
      ...(country ? { country } : {}),
      sources: passages,
    };
    return {
      event,
      passages,
      posts: new Set(passages.map(postOf)).size,
      outlets: independentOutlets(event),
    };
  });
}

/** How many posts the rows rest on together. */
export const postCount = (rows: readonly EventRow[]): number =>
  new Set(rows.flatMap((r) => r.passages.map(postOf))).size;

/** Rows under one heading: what lies ahead, a day, month or year, or what states no date. */
export interface EventGroup {
  kind: "ahead" | "period" | "undated";
  /** "2026-12-21", "2026-12" or "2026"; empty unless `kind` is `period`. */
  period: string;
  rows: EventRow[];
  /** How many rows belong here, also when `rows` is cut (`firstRows`). */
  total: number;
}

/** An event dated after `today` (an ISO day). One dated only by the current year is not ahead. */
export const isAhead = (e: ReportedEvent, today: string): boolean =>
  !!e.date && eventTime(e) > today;

/**
 * Rows by when they happened, in the order given. By month, what states no date comes last, on its
 * own. By day, for a list too long to read to its end, it sits on the day it was reported: most
 * events of a much reported system state no date, and the newest would otherwise be at the bottom.
 */
export function groupEventRows(
  rows: readonly EventRow[],
  today: string,
  by: "month" | "day",
): EventGroup[] {
  const groups = new Map<string, EventGroup>();
  for (const row of rows) {
    const { event } = row;
    const kind = isAhead(event, today)
      ? "ahead"
      : event.date || (by === "day" && eventTime(event))
        ? "period"
        : "undated";
    const period =
      kind !== "period"
        ? ""
        : by === "day"
          ? (event.date ?? eventTime(event))
          : event.date!.slice(0, 7);
    const key = `${kind}|${period}`;
    const group = groups.get(key);
    if (group) group.total = group.rows.push(row);
    else groups.set(key, { kind, period, rows: [row], total: 1 });
  }
  const all = [...groups.values()];
  return [...all.filter((g) => g.kind !== "undated"), ...all.filter((g) => g.kind === "undated")];
}

/** The groups down to the first `n` rows. Each still says how many it has in all. */
export function firstRows(groups: readonly EventGroup[], n: number): EventGroup[] {
  let left = n;
  return groups.flatMap((g) => {
    const rows = g.rows.slice(0, left);
    left -= rows.length;
    return rows.length ? [{ ...g, rows }] : [];
  });
}
