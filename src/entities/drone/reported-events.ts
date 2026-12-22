import { abbreviatedMonth, inflectedMonth, normalizeDate } from "@/entities/normalization/dates";
import { outletKey } from "@/entities/source/outlet-record";
import { activityPeriod } from "./activity";
import type { Drone, ExtractedEvent, ReportedEvent, ReportedEventSource } from "./types";
import { groupVoices } from "./verification-sources";

/**
 * Reported events: what reports say happened to a system, and where and when - seen, used, shot
 * down, captured, unveiled. Not a property (specs) and not a count over a period (activity.ts): a
 * single occurrence with a place and a time.
 *
 * Pure. The same event from two outlets is ONE event with two sources. Events merge on kind,
 * country, place and resolved day together, never on kind alone: "a Shahed was shot down" is not
 * one event.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const cap = (w: string) => (w ? w[0]!.toUpperCase() + w.slice(1) : w);
/** The month a word next to a day number names. "may" in lower case is a verb, not the month. */
const monthOfWord = (w: string) =>
  w === "may"
    ? undefined
    : (inflectedMonth(cap(w.toLowerCase())) ?? inflectedMonth(w) ?? abbreviatedMonth(w));

function isoDay(y: number, m: number, d: number): string | undefined {
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const YESTERDAY = /(?:^|[^\p{L}])(?:yesterday|вчора|вчера)(?![\p{L}])/iu;
const TODAY =
  /(?:^|[^\p{L}])(?:today|tonight|overnight|this (?:morning|afternoon|evening)|last night|сьогодні|сегодня|вночі|сегодня)(?![\p{L}])/iu;
/** "12 March", "12th of March 2025", "9 Dec.", "12 серпня". Not the minutes of "7:30 Dec. 9". */
const DAY_MONTH =
  /(?<!\d|\d[:.])(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(\p{L}+)\.?(?:,?\s+((?:19|20)\d\d))?/giu;
/** "March 12", "March 12th, 2025", "Dec. 9". */
const MONTH_DAY =
  /(\p{L}+)(?:\.\s*|\s+)(\d{1,2})(?:st|nd|rd|th)?(?![\d:])(?:,?\s+((?:19|20)\d\d))?/giu;

const SPAN = "(?:[-–—/&,]|(?:to|and|or|through|until|till|по|до|и|і|й|та|или|або)(?=\\s))";
/** Another day number before the date, not a time: "10-" in "10-13 December", "1 to ". */
const SPAN_BEFORE = new RegExp(`(?<![\\d:.])\\d{1,2}(?:st|nd|rd|th)?\\s*${SPAN}\\s*$`, "iu");
/** Another day number after the date, not a time: "/21" in "Dec. 20/21", " and 10". */
const SPAN_AFTER = new RegExp(
  `^\\s*${SPAN}\\s*(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?(?![\\d:]|\\s*[ap]\\.?m)`,
  "iu",
);
/** Words that place the event beside the day they lead up to: "before Dec. 8", "the week of". */
const BESIDE_THE_DAY =
  /(?:^|[^\p{L}])(?:before|until|till|by|after|prior to|ahead of|week of|до|после|після|перед)\s+(?:\p{L}+day,?\s+)?$/iu;
/** A year told by its distance from the report's, which the latest such day is not. */
const OTHER_YEAR =
  /(?:last|next|previous) year|years? (?:earlier|ago|before)|прошлого года|минулого року/iu;

interface StatedDay {
  day: number;
  month: number;
  year?: number;
  /** One end of several days, or a day the event is only placed beside. */
  span: boolean;
  beside: boolean;
}

/** Every day with a month that a wording states, in both word orders. */
function statedDays(text: string): StatedDay[] {
  const out: StatedDay[] = [];
  const read = (within: string, pattern: RegExp, dayAt: 1 | 2) =>
    within.replace(pattern, (...m) => {
      const match = m[0] as string;
      const month = monthOfWord(m[dayAt === 1 ? 2 : 1] as string);
      if (!month) return match;
      const at = m[4] as number;
      const before = within.slice(0, at);
      out.push({
        day: +(m[dayAt] as string),
        month,
        ...(m[3] ? { year: +(m[3] as string) } : {}),
        span: SPAN_BEFORE.test(before) || SPAN_AFTER.test(within.slice(at + match.length)),
        beside: BESIDE_THE_DAY.test(before),
      });
      // Taken: "December 10" is not read out of "9 December 10 a.m.".
      return "#".repeat(match.length);
    });
  read(read(text, DAY_MONTH, 1), MONTH_DAY, 2);
  return out;
}

/**
 * The date a report states, as far as it allows: an ISO day, a month ("2025-08") or a year
 * ("2025"). A day or month without a year is the latest such date on or before the post was
 * published, as `activityPeriod` places a month; "yesterday" and "today" are read against the post.
 * Nothing is resolved from a wording that states no date, and no single day from one that states
 * several ("Dec. 20/21", "December 5 to 11"): those give at most the month they share.
 */
export function resolveEventDate(
  wording: string | undefined,
  publishedAt: string | undefined,
): string | undefined {
  const text = wording?.trim();
  if (!text) return undefined;
  const iso = normalizeDate(text);
  if (iso) return iso;
  const ym = /^(20\d\d)-(\d{2})$/.exec(text);
  if (ym) return +ym[2]! >= 1 && +ym[2]! <= 12 ? text : undefined;
  if (/^20\d\d$/.test(text)) return text;

  const published = new Date(publishedAt ?? "");
  const known = !Number.isNaN(published.getTime());
  const py = published.getUTCFullYear();
  const pm = published.getUTCMonth() + 1;
  const pd = published.getUTCDate();
  if (known) {
    if (YESTERDAY.test(text)) {
      const t = new Date(Date.UTC(py, pm - 1, pd - 1));
      return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    }
    if (TODAY.test(text)) return isoDay(py, pm, pd);
  }

  const days = statedDays(text);
  const first = days[0];
  if (first) {
    if (days.some((d) => d.beside || d.month !== first.month)) return undefined;
    if (days.every((d) => !d.span && d.day === first.day)) {
      const year = days.find((d) => d.year)?.year;
      if (year) return isoDay(year, first.month, first.day);
      if (!known || OTHER_YEAR.test(text)) return undefined;
      // The post's day is read in UTC, and its own calendar can be a day ahead of that.
      const latest = Date.UTC(py, pm - 1, pd + 1);
      const y = [py + 1, py].find((v) => Date.UTC(v, first.month - 1, first.day) <= latest);
      return isoDay(y ?? py - 1, first.month, first.day);
    }
  }

  // A month or a year alone is read the way an activity figure's period is.
  const capped = text.replace(/\p{L}+/gu, (w) => (w === "may" ? w : cap(w)));
  const { period } = activityPeriod(capped, publishedAt ?? "");
  if (!period?.from || !period.to) return undefined;
  if (period.from.slice(0, 7) === period.to.slice(0, 7)) return period.from.slice(0, 7);
  if (period.from.endsWith("-01-01") && period.to.endsWith("-12-31"))
    return period.from.slice(0, 4);
  return undefined;
}

export interface EventContext {
  source: string;
  sourceId?: string;
  /** When the report was read. */
  date: string;
  /** When the post was published; a date without a year and "yesterday" are placed against it. */
  publishedAt?: string;
  extractionEngine?: string;
  model?: string;
}

const fold = (s: string | undefined) =>
  (s ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** One report of an event as a record, with its date resolved. */
export function toReportedEvent(e: ExtractedEvent, ctx: EventContext): ReportedEvent {
  const wording = e.date?.trim();
  const date = resolveEventDate(wording, ctx.publishedAt);
  const place = e.place?.trim();
  return {
    id: crypto.randomUUID(),
    kind: e.kind,
    ...(date ? { date } : {}),
    ...(wording ? { dateLabel: wording } : {}),
    ...(place ? { place } : {}),
    ...(e.country ? { country: e.country } : {}),
    sources: [
      {
        source: ctx.source,
        ...(ctx.sourceId ? { sourceId: ctx.sourceId } : {}),
        evidence: e.evidence,
        date: ctx.date,
        ...(ctx.publishedAt ? { publishedAt: ctx.publishedAt } : {}),
        ...(wording ? { wording } : {}),
        ...(ctx.extractionEngine ? { extractionEngine: ctx.extractionEngine } : {}),
        ...(ctx.model ? { model: ctx.model } : {}),
        ...(e.confidence !== undefined ? { confidence: e.confidence } : {}),
      },
    ],
  };
}

/**
 * The UTC day of a stored time. An RSS post keeps its feed's "Tue, 22 Dec 2026 08:26:27 +0000". A
 * time without a zone is read as UTC: read as local, its day would depend on the machine.
 */
const utcDay = (at: string | undefined): string => {
  if (!at) return "";
  const zoned = /(?:[A-Z]{1,5}|[+-]\d\d:?\d\d)$/.test(at);
  if (!zoned && /^\d{4}-\d\d-\d\d/.test(at)) return at.slice(0, 10);
  const t = Date.parse(zoned ? at : `${at} UTC`);
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
};

/** The day a report was published, where its post says so. */
export const publishedOn = (s: ReportedEventSource): string => utcDay(s.publishedAt);

/** The day a report was published, or was read when its post carries no date. */
export const reportedOn = (s: ReportedEventSource): string => publishedOn(s) || utcDay(s.date);

/** The day a report was published, standing in for the day of an event it dates no further. */
const reportDay = (e: ReportedEvent) => (e.sources[0] ? reportedOn(e.sources[0]) : "");

/**
 * Same kind, country, place (folded) and resolved day - or month when only a month is known. An
 * event that dates itself no further is placed by the day its report was published, so a weekly
 * "Shahed seen over Kyiv" without a date does not collapse into one event for good.
 */
export function sameEvent(a: ReportedEvent, b: ReportedEvent): boolean {
  if (a.kind !== b.kind) return false;
  if ((a.country ?? "") !== (b.country ?? "")) return false;
  if (fold(a.place) !== fold(b.place)) return false;
  if (a.date || b.date) return a.date === b.date;
  return reportDay(a) === reportDay(b);
}

export const sourceKey = (s: ReportedEventSource) =>
  `${s.sourceId ?? s.source}|${fold(s.evidence)}`;

/** Both lists' sources; the same post and quote once. */
export function joinSources(
  a: readonly ReportedEventSource[],
  b: readonly ReportedEventSource[],
): ReportedEventSource[] {
  const have = new Set(a.map(sourceKey));
  const out = [...a];
  for (const s of b) {
    if (have.has(sourceKey(s))) continue;
    have.add(sourceKey(s));
    out.push(s);
  }
  return out;
}

/**
 * Add events an entry does not already hold. An event it does hold gains the new sources; a
 * source it already has (the same post and quote) is not added twice.
 */
export function withReportedEvents(
  existing: readonly ReportedEvent[] | undefined,
  add: readonly ReportedEvent[],
): ReportedEvent[] {
  const out = (existing ?? []).map((e) => ({ ...e, sources: [...e.sources] }));
  for (const e of add) {
    const hit = out.find((o) => sameEvent(o, e));
    if (!hit) {
      out.push({ ...e, sources: [...e.sources] });
      continue;
    }
    hit.sources = joinSources(hit.sources, e.sources);
    if (!hit.dateLabel && e.dateLabel) hit.dateLabel = e.dateLabel;
  }
  return out;
}

/** The entry with this reading's events filed under it; the entry itself when there are none. */
export function addReportedEvents(
  drone: Drone,
  events: readonly ExtractedEvent[] | undefined,
  ctx: EventContext,
): Drone {
  if (!events?.length) return drone;
  return {
    ...drone,
    reportedEvents: withReportedEvents(
      drone.reportedEvents,
      events.map((e) => toReportedEvent(e, ctx)),
    ),
  };
}

/**
 * The events with this post's sources removed, for re-analysis: an event with no source left is
 * dropped. Returns the same array when nothing of the post was in it.
 */
export function retractEventSources(
  events: readonly ReportedEvent[],
  mine: (s: ReportedEventSource) => boolean,
): ReportedEvent[] {
  if (!events.some((e) => e.sources.some(mine))) return events as ReportedEvent[];
  return events.flatMap((e) => {
    if (!e.sources.some(mine)) return [e];
    const sources = e.sources.filter((s) => !mine(s));
    return sources.length ? [{ ...e, sources }] : [];
  });
}

/** Start of the span a resolved date covers, as a sortable ISO day. */
const startOf = (date: string) =>
  date.length === 4 ? `${date}-01-01` : date.length === 7 ? `${date}-01` : date;

/** When an event is placed for sorting: its date, else the day it was first reported. */
export const eventTime = (e: ReportedEvent): string =>
  e.date ? startOf(e.date) : (e.sources.map(reportedOn).filter(Boolean).sort()[0] ?? "");

/** Newest first, for a timeline. A month or a year comes after the days that start with it. */
export const timeline = (events: readonly ReportedEvent[]): ReportedEvent[] =>
  [...events].sort(
    (a, b) =>
      eventTime(b).localeCompare(eventTime(a)) || (b.date ?? "").localeCompare(a.date ?? ""),
  );

/**
 * How many independent outlets report an event: the independence counting of verification-sources
 * (one outlet, however many of its feeds, counts once).
 */
export function independentOutlets(e: ReportedEvent): number {
  const voices = e.sources.map((s, i) => ({
    outlet: outletKey(s.source) || s.source.trim().toLowerCase() || ` unknown:${i}`,
    contentHash: undefined,
  }));
  return groupVoices(voices).length;
}

/**
 * The earliest the system is placed: its earliest dated event, or the earliest report of any event
 * when that is earlier. A report is what the sources' publication date says, so an event dated
 * only by its report is placed there.
 */
export function firstSeen(
  drone: Pick<Drone, "reportedEvents">,
): { date: string; basis: "event" | "report"; event: ReportedEvent } | undefined {
  let best: { date: string; basis: "event" | "report"; event: ReportedEvent } | undefined;
  for (const e of drone.reportedEvents ?? []) {
    const candidates: { date: string; basis: "event" | "report" }[] = [];
    if (e.date) candidates.push({ date: startOf(e.date), basis: "event" });
    for (const s of e.sources) candidates.push({ date: reportedOn(s), basis: "report" });
    for (const c of candidates)
      if (c.date && (!best || c.date < best.date)) best = { ...c, event: e };
  }
  return best;
}

/** The host and path of a source string's link ("Outlet · https://…"), when it has one. */
export const sourceUrl = (source: string): string | undefined =>
  source
    .split(" · ")
    .find((p) => /^https?:\/\//i.test(p.trim()))
    ?.trim();
