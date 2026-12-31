import type { MonitoredSource, SourcePlatform } from "@/entities/source/types";
import type { RadarPost } from "./record";
import type { PostFacts } from "./reports";
import { DAY_MS, WEEK_MS, utcDay, weekDays, weekOf, weeksEnd } from "./weeks";

/**
 * The collection strip: how much was read, of what and through which gate, week by week. A rise in
 * the lists under it may only mean that the app began to read more, and this is where that shows.
 */

/** Weeks read beside the newest one. Eight are needed for a verdict; the rest say "highest in n". */
export const EARLIER_WEEKS = 12;
/** The weeks a week is held against until eight are recorded. */
export const COMPARED_WEEKS = 4;
/** Recorded weeks under one gate version that "more than usual" needs. */
export const VERDICT_WEEKS = 8;
/** Days shown one by one, the ones after the newest week among them. */
const DAYS_SHOWN = 14;
/**
 * The share of a day's judged posts that must carry the gate's version. Not all do: a post let past
 * the gate has none, and one such post must not cost a week.
 */
const STAMPED_SHARE = 0.9;

/** A change to our own reading that moves the numbers without anything having happened outside. */
export interface ReadingChange {
  /** The UTC day it was committed, or that a post first carried it. That day may have met either. */
  day: string;
  /** filter: which posts are analysed. dates: which of those can count in a level. */
  about: "filter" | "dates";
  /** What happened, for a sentence that begins "On 30 Dec ...". */
  did: string;
  what: string;
}

/**
 * The changes that the recorded posts do not show: those to the relevance gate from before posts
 * carried its version (`src/shared/infra/ingest/ingest-relevance.ts`; later ones show as versions on
 * the posts), and the day web pages began to be dated (`src/shared/infra/sources/page-date.ts`).
 */
export const KNOWN_CHANGES: readonly ReadingChange[] = [
  {
    day: "2026-12-11",
    about: "filter",
    did: "the relevance filter began to learn terms",
    what: "The filter began to learn terms from posts it had wrongly set aside, and keeps posts that carry one.",
  },
  {
    day: "2026-12-30",
    about: "filter",
    did: "the relevance filter was rewritten",
    what: "The filter was rewritten to read whole words. On the 30 days before, 28% of the posts it had kept would have been set aside.",
  },
  {
    day: "2026-12-31",
    about: "dates",
    did: "web pages began to get the publication date their markup states",
    what: "Web pages get the publication date their markup states. Until then none had a date, and no list counted them. Pages collected from this day on count when they were read within 48 hours of that date. Pages stored before it have been given dates since, but only those that a figure was read from, so they stay out of the weeks.",
  },
];

/** How many posts were collected, and what the gate made of them. */
export interface Collected {
  /** Every post: analysed, dropped and copies. */
  collected: number;
  analysed: number;
  dropped: number;
  copies: number;
  /** Sources that gave at least one post, our own search left out. */
  sources: number;
}

export interface StripDay extends Collected {
  day: string;
  /** Whether the day is in the newest week; the days after it are in none yet. */
  inWeek: boolean;
}

export interface StripWeek extends Collected {
  from: string;
  to: string;
  /** Fetched by our own search, among the collected. */
  ownSearch: number;
  /** No date, or only the collector's own clock. */
  undated: number;
  /** A date of a kind the source did not state. */
  unsureDate: number;
  /** Judged posts per gate version. */
  gates: { version: string | null; posts: number }[];
  /** Analysed posts per pipeline version that last read them, most first. */
  readers: { version: string | null; posts: number }[];
  /** Read by a fallback because a model did not answer. */
  degraded: number;
  /** Entries first created that week from reports. */
  newEntries: number;
  /** Judged before the recording began: these rows say how the archive had them that night. */
  backfilled: number;
  /** Days without a post: the app was down, and the week's numbers are low for that. */
  emptyDays: number;
  /** Every day was recorded as it was read, under today's gate: the week counts towards a verdict. */
  recorded: boolean;
}

/**
 * new: gave no post in any week read before the newest one. back: none in the four weeks before it,
 * some earlier. silent: gave posts in at least three of those four and none in the newest week nor
 * since. after: its first posts came after the newest week, and the next weeks will rise for it.
 * paused: gave posts before the newest week and since it, and none in it.
 */
export type SourceChange = "new" | "back" | "silent" | "after" | "paused";

export interface SourceWeek {
  id: string;
  name: string;
  platform?: SourcePlatform;
  /** Posts in the newest week. */
  week: number;
  /** In each of the four weeks before, the nearest first. */
  before: number[];
  /** In the whole days since the newest week ended. */
  since: number;
  change?: SourceChange;
  /** Every post of the four weeks before came without a date, and some since then have one. */
  datesBegan?: true;
}

/** How far the recording has come towards the weeks a verdict compares. */
export interface RecordedWeeks {
  have: number;
  need: number;
  gate: string;
  /** The day the first row of all was recorded; posts judged before it were recorded that day. */
  began: string;
  /** The first day of the weeks read that counts under that gate; while none has, the first that can. */
  since: string;
  /** The day of the scan that first has them all, if no day is lost. */
  ready: string;
}

/**
 * How far the recording has come towards a verdict on the newest week, which needs that week recorded
 * and eight recorded weeks before it.
 */
export interface VerdictWeeks {
  /** Recorded weeks before the newest one. */
  have: number;
  need: number;
  /** The newest week was recorded: without that there is nothing to compare. */
  thisWeek: boolean;
  /** Weeks that were recorded as they were read, with some posts judged under another filter. */
  otherFilter: number;
  /** The day of the scan that can first give the verdict, if no day is lost. */
  ready: string;
}

export interface Strip {
  /** Newest first. */
  weeks: StripWeek[];
  /** Oldest first, through the day before the scan. */
  days: StripDay[];
  /** Sources with a post in any of the counts shown, most posts in the newest week first. */
  sources: SourceWeek[];
  /** Posts that wait to be judged, or failed, at the scan: in no count above until they are read. */
  waiting: { pending: number; failed: number };
  /** Changes to what is read and what can count, oldest first. */
  changes: ReadingChange[];
  recordedWeeks: RecordedWeeks;
  verdict: VerdictWeeks;
}

const isDated = (p: RadarPost) => p.dateBasis !== "none" && p.dateBasis !== "collection";

const isJudged = (p: RadarPost) => p.status !== "duplicate";

function collected(posts: readonly RadarPost[]): Collected {
  const n = (status: RadarPost["status"]) => posts.filter((p) => p.status === status).length;
  return {
    collected: posts.length,
    analysed: n("processed"),
    dropped: n("irrelevant"),
    copies: n("duplicate"),
    sources: new Set(posts.filter((p) => !p.ownSearch).map((p) => p.sourceId)).size,
  };
}

/** The share of judged posts the gate dropped; undefined when none was judged. */
export const droppedShare = (c: Pick<Collected, "analysed" | "dropped">): number | undefined =>
  c.analysed + c.dropped > 0 ? c.dropped / (c.analysed + c.dropped) : undefined;

function tally<T>(items: readonly T[], of: (item: T) => string | undefined) {
  const n = new Map<string | null, number>();
  for (const item of items) n.set(of(item) ?? null, (n.get(of(item) ?? null) ?? 0) + 1);
  return [...n]
    .map(([version, posts]) => ({ version, posts }))
    .sort((a, b) => b.posts - a.posts || (a.version ?? "").localeCompare(b.version ?? ""));
}

const groupBy = <K, T>(items: readonly T[], key: (item: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const list = out.get(key(item));
    if (list) list.push(item);
    else out.set(key(item), [item]);
  }
  return out;
};

export interface StripInput {
  now: number;
  posts: readonly RadarPost[];
  facts: ReadonlyMap<string, PostFacts>;
  /** When entries made from reports were created. */
  createdAt: readonly string[];
  sources: readonly Pick<MonitoredSource, "id" | "name" | "platform">[];
  waiting: Strip["waiting"];
  /** The gate version in force now. */
  gate: string;
  /** When the first row of all was recorded. */
  began: string;
}

export function collectionStrip(input: StripInput): Strip {
  const { now, posts, facts, gate } = input;
  const end = weeksEnd(now);
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const byDay = groupBy(posts, (p) => utcDay(Date.parse(p.collectedAt)));
  const byWeek = groupBy(posts, (p) => weekOf(Date.parse(p.collectedAt), end));
  const first = posts.map((p) => p.collectedAt.slice(0, 10)).sort()[0];
  const whole = first ? Math.max(0, Math.floor((end - Date.parse(first)) / WEEK_MS)) : 0;
  const count = Math.min(EARLIER_WEEKS + 1, Math.max(1, whole));

  // One post recorded from the archive or judged under another gate spoils its day.
  const otherGate = (p: RadarPost) => (p.gateVersion ?? gate) !== gate;
  const spoiled = (judged: readonly RadarPost[]) =>
    judged.some((p) => p.backfilled || otherGate(p));
  const judgedOn = (day: number) => (byDay.get(utcDay(day)) ?? []).filter(isJudged);
  // The recording began in the middle of it, so what came before was recorded from the archive.
  const isFirst = (day: number) => utcDay(day) === input.began.slice(0, 10);
  // A day without a judged post was not recorded either: the app was down.
  const goodDay = (day: number): boolean => {
    const judged = judgedOn(day);
    if (!judged.length || isFirst(day) || spoiled(judged)) return false;
    return judged.filter((p) => p.gateVersion === gate).length >= STAMPED_SHARE * judged.length;
  };

  /** A day that would count had the filter not been another one. */
  const goodButForGate = (day: number): boolean => {
    const judged = judgedOn(day);
    return judged.length > 0 && !isFirst(day) && !judged.some((p) => p.backfilled);
  };

  const weeks = Array.from({ length: count }, (_, week): StripWeek => {
    const of = byWeek.get(week) ?? [];
    const judged = of.filter(isJudged);
    return {
      ...weekDays(week, end),
      ...collected(of),
      ownSearch: of.filter((p) => p.ownSearch).length,
      undated: of.filter((p) => !isDated(p)).length,
      unsureDate: of.filter((p) => p.dateBasis === "unstamped").length,
      gates: tally(judged, (p) => p.gateVersion),
      readers: tally(
        judged.filter((p) => p.status === "processed"),
        (p) => facts.get(p.postId)?.reader,
      ),
      degraded: of.filter((p) => facts.get(p.postId)?.degraded).length,
      newEntries: input.createdAt.filter((at) => weekOf(Date.parse(at), end) === week).length,
      backfilled: of.filter((p) => p.backfilled).length,
      emptyDays: daysOf(week, end).filter((day) => !byDay.has(utcDay(day))).length,
      recorded: daysOf(week, end).every(goodDay),
    };
  });

  const days = Array.from({ length: DAYS_SHOWN }, (_, i): StripDay => {
    const at = today - (DAYS_SHOWN - i) * DAY_MS;
    return {
      day: utcDay(at),
      ...collected(byDay.get(utcDay(at)) ?? []),
      inWeek: weekOf(at, end) === 0,
    };
  });

  // Today's posts so far may have spoiled it already.
  const mayCount = (day: number) =>
    day > today || (day === today ? !isFirst(day) && !spoiled(judgedOn(day)) : goodDay(day));
  /** Which whole weeks count, seen from a later scan if every day from here on is recorded. */
  const countOn = (scan: number) =>
    Array.from({ length: EARLIER_WEEKS + 1 }, (_, week) =>
      daysOf(week, weeksEnd(scan)).every(mayCount),
    );
  let ready = today;
  while (countOn(ready).filter(Boolean).length < VERDICT_WEEKS) ready += DAY_MS;
  const canJudge = ([newest, ...before]: boolean[]) =>
    !!newest && before.filter(Boolean).length >= VERDICT_WEEKS;
  let verdictOn = today;
  while (!canJudge(countOn(verdictOn))) verdictOn += DAY_MS;
  const good = [...byDay.keys()].filter(
    (day) => Date.parse(day) < today && goodDay(Date.parse(day)),
  );
  const recordedWeeks: RecordedWeeks = {
    have: weeks.filter((w) => w.recorded).length,
    need: VERDICT_WEEKS,
    gate,
    began: input.began.slice(0, 10),
    since: good.sort()[0] ?? utcDay(mayCount(today) ? today : today + DAY_MS),
    ready: utcDay(ready),
  };

  return {
    weeks,
    days,
    sources: sourceWeeks(input, byWeek, today),
    waiting: input.waiting,
    changes: [...KNOWN_CHANGES, ...versionChanges(posts)].sort((a, b) =>
      a.day.localeCompare(b.day),
    ),
    recordedWeeks,
    verdict: {
      have: weeks.slice(1).filter((w) => w.recorded).length,
      need: VERDICT_WEEKS,
      thisWeek: !!weeks[0]?.recorded,
      otherFilter: weeks.filter(
        (w, i) =>
          !w.recorded &&
          daysOf(i, end).every(goodButForGate) &&
          daysOf(i, end).some((day) => judgedOn(day).some(otherGate)),
      ).length,
      ready: utcDay(verdictOn),
    },
  };
}

/** Each gate version the posts carry, but the oldest, with the day the first post with it came. */
function versionChanges(posts: readonly RadarPost[]): ReadingChange[] {
  const first = new Map<string, string>();
  for (const { gateVersion: v, collectedAt } of posts)
    if (v && !(first.get(v)! <= collectedAt)) first.set(v, collectedAt);
  return [...first]
    .sort(([, a], [, b]) => a.localeCompare(b))
    .slice(1)
    .map(([version, at]) => ({
      day: at.slice(0, 10),
      about: "filter" as const,
      did: `the relevance filter changed to version ${gateNumber(version)}`,
      what: `Version ${gateNumber(version)} of the filter took over.`,
    }));
}

/** "1" of "gate/1". */
export const gateNumber = (version: string): string => version.replace(/^gate\//, "");

/** The first moment of each day of a week, oldest first. */
const daysOf = (week: number, end: number) =>
  Array.from({ length: 7 }, (_, i) => end - (week + 1) * WEEK_MS + i * DAY_MS);

function sourceWeeks(
  input: StripInput,
  byWeek: ReadonlyMap<number, readonly RadarPost[]>,
  today: number,
): SourceWeek[] {
  const end = weeksEnd(input.now);
  const known = new Map(input.sources.map((s) => [s.id, s]));
  interface Counts {
    post: RadarPost;
    weeks: Map<number, number>;
    since: number;
    /** Weeks with a dated post; those of the days since are negative. */
    dated: Set<number>;
  }
  const counts = new Map<string, Counts>();
  for (const [week, posts] of byWeek)
    for (const p of posts) {
      if (p.ownSearch) continue;
      const c = counts.get(p.sourceId) ?? { post: p, weeks: new Map(), since: 0, dated: new Set() };
      counts.set(p.sourceId, c);
      if (week < 0 && Date.parse(p.collectedAt) >= today) continue;
      if (isDated(p)) c.dated.add(week);
      if (week >= 0) c.weeks.set(week, (c.weeks.get(week) ?? 0) + 1);
      else c.since++;
    }
  return [...counts]
    .map(([id, c]): SourceWeek => {
      const at = (week: number) => c.weeks.get(week) ?? 0;
      const before = Array.from({ length: COMPARED_WEEKS }, (_, i) => at(i + 1));
      const earlier = [...c.weeks.keys()].some((w) => w > COMPARED_WEEKS);
      const change = changeOf({ week: at(0), before, earlier, since: c.since });
      const source = known.get(id);
      const platform = source?.platform ?? c.post.platform;
      const dated = [...c.dated];
      const datesBegan =
        before.some((n) => n > 0) &&
        dated.some((w) => w <= 0) &&
        !dated.some((w) => w > 0 && w <= COMPARED_WEEKS);
      return {
        id,
        name: source?.name ?? c.post.outlet,
        ...(platform ? { platform } : {}),
        week: at(0),
        before,
        since: c.since,
        ...(change ? { change } : {}),
        ...(datesBegan ? { datesBegan } : {}),
      };
    })
    .filter((s) => s.week + s.since + s.before.reduce((n, x) => n + x, 0) > 0)
    .sort((a, b) => b.week - a.week || b.since - a.since || a.name.localeCompare(b.name));
}

function changeOf(s: {
  week: number;
  before: readonly number[];
  earlier: boolean;
  since: number;
}): SourceChange | undefined {
  const active = s.before.filter((n) => n > 0).length;
  if (s.week > 0) return active > 0 ? undefined : s.earlier ? "back" : "new";
  if (s.since > 0) return active > 0 || s.earlier ? "paused" : "after";
  return active >= 3 ? "silent" : undefined;
}
