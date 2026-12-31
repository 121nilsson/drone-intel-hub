import { inCatalogueScope } from "@/entities/drone/headline-count";
import type { Drone } from "@/entities/drone/types";
import { checksOfReported, withChecks, type Check } from "./checks";
import { MAX_REPORTED, MIN_SOURCES, type ListContext } from "./most-reported";
import { levelOf, outletsOf } from "./reports";
import { reportedIn, type Reported } from "./row";
import { VERDICT_WEEKS, type StripWeek } from "./strip";
import { WEEK_MS, weeksEnd } from "./weeks";

/**
 * The verdict the counts wait for: which systems were reported more than usual, and which fell silent.
 * Usual is what eight weeks or more show that were recorded as they were read, under the filter in
 * force. A week made from the archive never counts, so there is no verdict before such weeks exist, and
 * none after the filter changes until there are eight again.
 */

/** So many times the median of the weeks compared, at least. */
export const TIMES_USUAL = 2;

/** Separate outlets a week over the weeks compared. */
export interface Usual {
  weeks: number;
  min: number;
  max: number;
  median: number;
}

export interface UsualRow extends Reported {
  /** This week without the outlets new to the counts: the number the rule judges. */
  steady: number;
  usual: Usual;
  checks: Check[];
}

export interface SilentRow {
  id: string;
  name: string;
  usual: Usual;
  /** Weeks of those compared in which enough outlets named it. */
  weeksReported: number;
  /** Outlets that named it in at least two of the weeks compared, and those of them read this week. */
  outlets: number;
  read: number;
  /** Posts of the week that are about it or may be, and count in no level. */
  beside: number;
}

export interface MoreThanUsual {
  /** Weeks compared for an entry that has existed in all of them. */
  weeks: number;
  rows: UsualRow[];
  over: number;
  /** Systems over the bar this week whose entry is too young for eight weeks to compare with. */
  tooNew: number;
  silent: SilentRow[];
  silentOver: number;
  /** What the rules gave in the earlier weeks that had eight to compare with, the nearest first. */
  earlier: { from: string; more: number; silent: number }[];
}

const medianOf = (values: readonly number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const usualOf = (sources: readonly number[]): Usual => ({
  weeks: sources.length,
  min: Math.min(...sources),
  max: Math.max(...sources),
  median: medianOf(sources),
});

/** More than in any week compared, and at least twice their median. */
export const isMoreThanUsual = (sources: number, usual: Usual): boolean =>
  sources >= MIN_SOURCES && sources > usual.max && sources >= TIMES_USUAL * usual.median;

/** Judges one week against the recorded weeks before it; undefined without eight of them. */
function judge(ctx: ListContext, weeks: readonly StripWeek[], level: LevelIn, week: number) {
  if (!weeks[week]?.recorded) return undefined;
  const before = weeks.flatMap((w, i) => (i > week && w.recorded ? [i] : []));
  if (before.length < VERDICT_WEEKS) return undefined;
  const end = weeksEnd(ctx.now);
  const fresh = ctx.reports.newOutlets(week);
  const systems = ctx.view.filter(inCatalogueScope);
  const comparedFor = (d: Drone) =>
    before.filter((w) => Date.parse(d.createdAt) <= end - (w + 1) * WEEK_MS);
  const more: { d: Drone; compared: number[]; steady: number; usual: Usual }[] = [];
  const silent: { d: Drone; compared: number[]; usual: Usual; weeksReported: number }[] = [];
  let tooNew = 0;
  for (const d of systems) {
    const now = level(d.id, week);
    if (now > 0 && now < MIN_SOURCES) continue;
    const compared = comparedFor(d);
    if (compared.length < VERDICT_WEEKS) {
      if (now) tooNew++;
      continue;
    }
    const sources = compared.map((w) => level(d.id, w));
    const usual = usualOf(sources);
    if (now) {
      const { counted } = ctx.reports.of(d.id, week);
      const steady = levelOf(
        counted.filter((p) => !fresh.has(p.outlet)),
        ctx,
      ).sources;
      if (isMoreThanUsual(steady, usual)) more.push({ d, compared, steady, usual });
    } else {
      const weeksReported = sources.filter((n) => n >= MIN_SOURCES).length;
      if (weeksReported * 2 > compared.length) silent.push({ d, compared, usual, weeksReported });
    }
  }
  return { weeks: before.length, more, silent, tooNew };
}

type LevelIn = (id: string, week: number) => number;

/** Each level is counted once: a week is compared with by every later one. */
function levels(ctx: ListContext): LevelIn {
  const held = new Map<string, number>();
  return (id, week) => {
    const key = `${week}|${id}`;
    let n = held.get(key);
    if (n === undefined) {
      const { counted } = ctx.reports.of(id, week);
      n = counted.length ? levelOf(counted, ctx).sources : 0;
      held.set(key, n);
    }
    return n;
  };
}

/** Undefined while the weeks for it are not there: then the page says how far they have come. */
export function* moreThanUsual(
  ctx: ListContext,
  weeks: readonly StripWeek[],
): Generator<void, MoreThanUsual | undefined> {
  const level = levels(ctx);
  const now = judge(ctx, weeks, level, 0);
  if (!now) return undefined;
  yield;
  const rows = now.more.map(({ d, compared, steady, usual }): UsualRow => {
    const reports = ctx.reports.of(d.id, 0);
    const row = reportedIn({ id: d.id, name: d.name }, reports, ctx, d);
    const shareIn = (week: number) => ({
      posts: ctx.reports.of(d.id, week).counted.length,
      of: ctx.reports.stream(week),
    });
    const checks = checksOfReported({
      reports,
      level: row.level,
      system: d,
      named: ctx.reports.named,
      newOutlets: ctx.reports.newOutlets(0),
      now: shareIn(0),
      compared: compared.map(shareIn),
      weeks: now.weeks,
    });
    return withChecks({ ...row, steady, usual }, checks);
  });
  const above = (r: UsualRow) => r.steady - r.usual.max;
  rows.sort((a, b) => above(b) - above(a) || b.steady - a.steady || a.name.localeCompare(b.name));
  yield;
  const read = ctx.reports.outlets(0);
  const silent = now.silent.map(({ d, compared, usual, weeksReported }): SilentRow => {
    const weeksOf = new Map<string, number>();
    for (const w of compared)
      for (const o of outletsOf(ctx.reports.of(d.id, w).counted))
        weeksOf.set(o, (weeksOf.get(o) ?? 0) + 1);
    const usually = [...weeksOf].filter(([, n]) => n >= 2).map(([o]) => o);
    const { matched, beside } = ctx.reports.of(d.id, 0);
    return {
      id: d.id,
      name: d.name,
      usual,
      weeksReported,
      outlets: usually.length,
      read: usually.filter((o) => read.has(o)).length,
      beside: matched.length + Object.values(beside).reduce((n, posts) => n + posts.length, 0),
    };
  });
  silent.sort((a, b) => b.usual.median - a.usual.median || a.name.localeCompare(b.name));
  const earlier: MoreThanUsual["earlier"] = [];
  for (const [week, { from }] of weeks.entries()) {
    if (!week) continue;
    yield;
    const then = judge(ctx, weeks, level, week);
    if (then) earlier.push({ from, more: then.more.length, silent: then.silent.length });
  }
  return {
    weeks: now.weeks,
    rows: rows.slice(0, MAX_REPORTED),
    over: rows.length,
    tooNew: now.tooNew,
    silent: silent.slice(0, MAX_REPORTED),
    silentOver: silent.length,
    earlier,
  };
}
