import {
  abbreviatedMonth,
  inflectedMonth,
  monthNamed,
  normalizeDate,
} from "@/entities/normalization/dates";
import { readTime } from "@/entities/dispatch/post-time";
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

const YESTERDAY = /(?:^|[^\p{L}])(?<!day before )(?:yesterday|вчора|вчера)(?![\p{L}])/iu;
const TODAY =
  /(?:^|[^\p{L}])(?:today|tonight|overnight|this (?:morning|afternoon|evening)|last night|сьогодні|сегодня|вночі|сегодня)(?![\p{L}])/iu;
const YEAR = "(?:(?:,\\s*|\\s+)((?:19|20)\\d\\d)(?!\\d))?";
/** "12 March", "12th of March 2025", "9 Dec.", "12 серпня". Not the minutes of "7:30 Dec. 9". */
const DAY_MONTH = new RegExp(
  `(?<!\\d|\\d[:.])(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(\\p{L}+)\\.?${YEAR}`,
  "giu",
);
/** "March 12", "March 12th, 2025", "Dec. 9". */
const MONTH_DAY = new RegExp(
  `(\\p{L}+)(?:\\.\\s*|\\s+)(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])${YEAR}`,
  "giu",
);

const WEEKDAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
/** What makes the number before it a time of day: "10 a.m.", "18 часов", "5 to 7 p.m.", ".30". */
const CLOCK =
  "(?:[:.h]\\d|(?:\\s*(?:-|–|to|до)\\s*\\d{1,2})?\\s*(?:[ap]\\.?\\s?m(?!\\p{L})|hours|hrs|noon|o.clock|in the (?:morning|afternoon|evening)|(?:kyiv|kiev|moscow|local) time|годин|год(?!\\p{L})|ранку|вечора|ночі|дня|час|утра|вечера|ночи))";
const SPAN =
  "(?:[-‐‑–—−/&]+|,|(?:to|and|or|through|thru|into|until|till|по|до|на|и|і|й|та|или|або)(?=\\s))";
/** Another day number before the date, not a time: "10-" in "10-13 December", "8 на ". */
const SPAN_BEFORE = new RegExp(
  `(?<![\\d:.]|\\p{L}-)\\d{1,2}(?:st|nd|rd|th)?\\s*${SPAN}\\s*(?:the\\s+)?(?:${WEEKDAY},?\\s+)?$`,
  "iu",
);
/** Another day number after the date, not a time: "/21" in "Dec. 20/21", " and 10". */
const SPAN_AFTER = new RegExp(
  `^\\s*${SPAN}\\s*(?:(?:the|on|early|late|morning|evening|night|of|${WEEKDAY}),?\\s+){0,5}\\d{1,2}(?:st|nd|rd|th)?(?!\\d|${CLOCK})`,
  "iu",
);
/** Two digits that can be a year or a count: "9 Dec 25", "Dec. 9 '25". */
const SHORT_YEAR = new RegExp(`^,?\\s*(?:['’]\\s?\\d\\d|(?<!,\\s*)\\d\\d)(?!\\d|${CLOCK})`, "iu");
/** Words that place the event beside the day they lead up to: "before Dec. 8", "the week of". */
const BESIDE_THE_DAY = new RegExp(
  `(?:^|[^\\p{L}])(?:before|until|till|by|after|prior to|ahead of|week (?:of|beginning|starting|ending)|до|після|после|перед)\\s+(?:on\\s+)?(?:the\\s+)?(?:${WEEKDAY},?\\s+)?$`,
  "iu",
);
/** With "yesterday" or "today" in the wording, the day a count began: "the first since Dec. 5". */
const SINCE_THE_DAY = new RegExp(`(?<!\\p{L})since\\s+(?:${WEEKDAY},?\\s+)?$`, "iu");
/** A year told by its distance from the report's, which the latest such day is not. */
const OTHER_YEAR =
  /(?:last|next|previous) year|years? (?:earlier|ago|before)|прошлого года|минулого року/iu;
/** "may" in lower case where it can only be the month: "on may 5", "may 2025". */
const LOWER_MAY =
  /(?<=(?:^|\s)(?:[Ii]n|[Oo]n|[Oo]f|[Ff]rom|[Ss]ince|[Ee]arly|[Ll]ate|[Mm]id)[\s-])may(?!\p{L})|(?<!\p{L})may(?=,?\s+(?:of\s+)?(?:19|20)\d\d)/gu;
/** A month and a year and nothing else: "Червень 2026 року", "June 2026". */
const MONTH_YEAR = /^(\p{L}+)\.?,?\s+((?:19|20)\d\d)(?:\s*(?:року|рік|р|года?|г)\.?)?$/iu;
/** A wording is a few words; a longer text is no date, and is not searched for one. */
const LONGEST_WORDING = 200;

interface StatedDay {
  day: number;
  month: number;
  year?: number;
  /** One end of several days. */
  span: boolean;
  /** A day the event is only placed beside. */
  beside: boolean;
  /** The day something has gone on since. */
  since: boolean;
  /** Followed by two digits that may be its year. */
  unclearYear: boolean;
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
      const after = within.slice(at + match.length);
      const spanBefore = SPAN_BEFORE.test(before);
      out.push({
        day: +(m[dayAt] as string),
        month,
        ...(m[3] ? { year: +(m[3] as string) } : {}),
        span: spanBefore || SPAN_AFTER.test(after),
        // "від 5 до 7 грудня": the word joins two days, it does not lead up to one.
        beside: !spanBefore && BESIDE_THE_DAY.test(before),
        since: SINCE_THE_DAY.test(before),
        unclearYear: !m[3] && SHORT_YEAR.test(after),
      });
      // Taken: "December 10" is not read out of "9 December 10 a.m.".
      return "#".repeat(match.length);
    });
  read(read(text, DAY_MONTH, 1), MONTH_DAY, 2);
  return out;
}

/** The days a wording states, an aside in brackets only where the rest states none. */
const daysOf = (text: string): StatedDay[] => {
  const outside = statedDays(text.replace(/\([^)]*\)/g, " "));
  return outside.length ? outside : statedDays(text);
};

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
  const text = wording?.trim().replace(LOWER_MAY, "May");
  if (!text || text.length > LONGEST_WORDING) return undefined;
  const iso = normalizeDate(text);
  if (iso) return iso;
  const ym = /^(20\d\d)-(\d{2})$/.exec(text);
  if (ym) return +ym[2]! >= 1 && +ym[2]! <= 12 ? text : undefined;
  if (/^20\d\d$/.test(text)) return text;
  const monthYear = MONTH_YEAR.exec(text);
  const month = monthYear && monthNamed(monthYear[1]!);
  if (month) return `${monthYear[2]}-${pad(month)}`;

  const published = new Date(readTime(publishedAt) ?? NaN);
  const known = !Number.isNaN(published.getTime());
  const py = published.getUTCFullYear();
  const pm = published.getUTCMonth() + 1;
  const pd = published.getUTCDate();
  /** "yesterday" and "today", read against the post. */
  const relative = ((): string | undefined => {
    if (!known) return undefined;
    if (YESTERDAY.test(text)) {
      const t = new Date(Date.UTC(py, pm - 1, pd - 1));
      return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    }
    return TODAY.test(text) ? isoDay(py, pm, pd) : undefined;
  })();

  // A stated day outranks "overnight" and "yesterday": the post can be days younger than either.
  const days = daysOf(text);
  const first = days[0];
  if (first) {
    if (days.some((d) => d.beside || (d.since && relative))) return relative;
    if (days.some((d) => d.unclearYear || d.month !== first.month)) return undefined;
    if (days.every((d) => !d.span && d.day === first.day)) {
      const year = days.find((d) => d.year)?.year;
      if (year) return isoDay(year, first.month, first.day);
      if (!known || OTHER_YEAR.test(text)) return undefined;
      // The post's day is read in UTC, and its own calendar can be a day ahead of that.
      const latest = Date.UTC(py, pm - 1, pd + 1);
      const y = [py + 1, py].find((v) => Date.UTC(v, first.month - 1, first.day) <= latest);
      return isoDay(y ?? py - 1, first.month, first.day);
    }
  } else if (relative) return relative;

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

/** The UTC day of a stored time, whichever format its feed wrote (post-time.ts). */
const utcDay = (at: string | undefined): string => {
  const t = readTime(at);
  return t === undefined ? "" : new Date(t).toISOString().slice(0, 10);
};

/** The day a report was published, where its post says so. */
export const publishedOn = (s: ReportedEventSource): string => utcDay(s.publishedAt);

/** The day a report was published, or was read when its post carries no date. */
export const reportedOn = (s: ReportedEventSource): string => publishedOn(s) || utcDay(s.date);

/** The day a report was published, standing in for the day of an event it dates no further. */
const reportDay = (e: ReportedEvent) => (e.sources[0] ? reportedOn(e.sources[0]) : "");

/** The days a month stands for when the report named them: "December 1 to 3" is not "15 to 18". */
const spanOf = (e: ReportedEvent) =>
  e.date?.length === 7 && e.dateLabel && statedDays(e.dateLabel).length ? fold(e.dateLabel) : "";

/**
 * Same kind, country, place (folded) and resolved day - or month when only a month is known, and
 * then the same days of it where the reports name them. An
 * event that dates itself no further is placed by the day its report was published, so a weekly
 * "Shahed seen over Kyiv" without a date does not collapse into one event for good.
 */
export function sameEvent(a: ReportedEvent, b: ReportedEvent): boolean {
  if (a.kind !== b.kind) return false;
  if ((a.country ?? "") !== (b.country ?? "")) return false;
  if (fold(a.place) !== fold(b.place)) return false;
  if (a.date || b.date) return a.date === b.date && spanOf(a) === spanOf(b);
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

/**
 * One report's word on when one event happened: the post, the quote, the wording of the date and
 * the event it is about. One quote can tell of several events and give each its own day.
 */
export const dateReadingKey = (
  e: Pick<ReportedEvent, "kind" | "country" | "place">,
  s: ReportedEventSource,
): string => [sourceKey(s), fold(s.wording), e.kind, e.country ?? "", fold(e.place)].join("|");

/** The analyst's word that a date read from one of the event's reports is not to be used. */
export const dateTakenBack = (
  drone: Pick<Drone, "undatedReports">,
  e: Pick<ReportedEvent, "kind" | "country" | "place" | "sources">,
) => {
  if (!drone.undatedReports?.length) return undefined;
  const keys = new Set(e.sources.map((s) => dateReadingKey(e, s)));
  return drone.undatedReports.find((r) => keys.has(r.key));
};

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
      events.map((e) => {
        const { date, ...undated } = toReportedEvent(e, ctx);
        const kept = dateTakenBack(drone, undated);
        const use = kept ? kept.date : date;
        return use ? { ...undated, date: use } : undated;
      }),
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
