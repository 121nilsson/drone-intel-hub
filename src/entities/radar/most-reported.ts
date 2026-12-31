import { inCatalogueScope } from "@/entities/drone/headline-count";
import type { Drone } from "@/entities/drone/types";
import { checksOfReported, withChecks, type Check } from "./checks";
import { fromKnownOutlets, levelOf, type WeekReports } from "./reports";
import { reportedIn, type Reported, type RowContext } from "./row";
import { COMPARED_WEEKS } from "./strip";
import { WEEK_MS, weeksEnd } from "./weeks";

/**
 * Which systems most sources reported in the week, with the weeks before beside. A table without a
 * verdict: "more than usual" waits for eight weeks recorded under one gate.
 */

/** Separate outlets a system needs to be in the table. */
export const MIN_SOURCES = 3;
/** Rows shown: a week has had up to a hundred systems over the bar. */
export const MAX_REPORTED = 15;
/** Earlier weeks a week must be above before "highest in n weeks" is said. */
const MIN_HIGHEST = 4;
/** Systems named in the summary on top of the page. */
export const MAX_ABOVE = 5;

export interface ReportedRow extends Reported {
  /**
   * Separate outlets a week over the weeks compared with. `weeks` is fewer than four for an entry
   * made since they began, which could not be reported in all of them.
   */
  before: { weeks: number; min: number; max: number };
  /** The same, week by week, the nearest first: every earlier week it was there for. */
  weekly: number[];
  /** Separate outlets this week without those that gave nothing in the four weeks before. */
  steady: number;
  /** So many weeks before this one, in a row, had fewer separate outlets each. */
  highestIn?: number;
  checks: Check[];
}

/**
 * How a row stands against the four weeks before: above each of them also without the outlets new to
 * us, above only with those, not above, or too young to say.
 */
export type Standing = "above" | "above_with_new" | "not_above" | "too_new";

export function standingOf(
  r: Pick<ReportedRow, "before" | "steady"> & { level: Pick<ReportedRow["level"], "sources"> },
): Standing {
  if (r.before.weeks < COMPARED_WEEKS) return "too_new";
  if (r.steady > r.before.max) return "above";
  return r.level.sources > r.before.max ? "above_with_new" : "not_above";
}

/** One system of the summary: a count beside its range, never a verdict. */
export interface AboveRow extends Pick<ReportedRow, "id" | "name" | "steady" | "before"> {
  /** More reading explains the rise as well as anything does (`more_volume`). */
  moreRead: boolean;
}

export interface MostReported {
  rows: ReportedRow[];
  /** Systems over the bar in the week, shown or not. */
  over: number;
  /** Of all those over the bar, the ones that stand "above", the furthest above first. */
  above: { rows: AboveRow[]; over: number };
}

export interface ListContext extends RowContext {
  now: number;
  reports: WeekReports;
  /** The catalogue as readers see it, without merged-away entries. */
  view: readonly Drone[];
  /** Whole weeks the archive has before the newest one, twelve at most. */
  earlierWeeks: number;
  /** Sources that gave no post in the four weeks before the week. */
  newSources(week: number): ReadonlySet<string>;
}

/** The systems over the bar in a week: the catalogue's subject only, or fighters would lead it. */
export function reportedSystems(ctx: ListContext, week: number): Drone[] {
  const named = new Set(ctx.reports.systems(week));
  return ctx.view.filter(
    (d) =>
      named.has(d.id) &&
      inCatalogueScope(d) &&
      levelOf(ctx.reports.of(d.id, week).counted, ctx).sources >= MIN_SOURCES,
  );
}

export function mostReported(ctx: ListContext): MostReported {
  const systems = reportedSystems(ctx, 0);
  const rows = systems
    .map((d) => rowOf(d, ctx))
    .sort(
      (a, b) =>
        b.level.sources - a.level.sources ||
        b.level.days - a.level.days ||
        b.level.posts - a.level.posts ||
        a.name.localeCompare(b.name),
    );
  return { rows: rows.slice(0, MAX_REPORTED), over: systems.length, above: aboveBefore(rows) };
}

function aboveBefore(rows: readonly ReportedRow[]): MostReported["above"] {
  const above = rows.filter((r) => standingOf(r) === "above");
  const by = (r: ReportedRow) => r.steady - r.before.max;
  return {
    // Those as far above keep the table's order, which puts the most outlets first.
    rows: [...above]
      .sort((a, b) => by(b) - by(a))
      .slice(0, MAX_ABOVE)
      .map(({ id, name, steady, before, checks }) => ({
        id,
        name,
        steady,
        before,
        moreRead: checks.some((c) => c.id === "more_volume" && c.value === "explains"),
      })),
    over: above.length,
  };
}

function rowOf(d: Drone, ctx: ListContext): ReportedRow {
  const reports = ctx.reports.of(d.id, 0);
  const row = reportedIn({ id: d.id, name: d.name }, reports, ctx, d);
  // Whole weeks the entry has existed in: it could not be reported before it was there.
  const age = Math.floor((weeksEnd(ctx.now) - WEEK_MS - Date.parse(d.createdAt)) / WEEK_MS);
  const known = Math.min(ctx.earlierWeeks, Math.max(0, age || 0));
  const earlier = Array.from({ length: known }, (_, i) => ctx.reports.of(d.id, i + 1).counted);
  const sources = earlier.map((posts) => levelOf(posts, ctx).sources);
  const compared = sources.slice(0, COMPARED_WEEKS);
  const higher = sources.findIndex((n) => n >= row.level.sources);
  const highestIn = higher < 0 ? sources.length : higher;
  const shareIn = (week: number, posts: number) => ({ posts, of: ctx.reports.stream(week) });
  const checks = checksOfReported({
    reports,
    level: row.level,
    system: d,
    named: ctx.reports.named,
    newSources: ctx.newSources(0),
    now: shareIn(0, row.level.posts),
    compared: compared.map((_, i) => shareIn(i + 1, earlier[i]!.length)),
    weeks: Math.min(COMPARED_WEEKS, ctx.earlierWeeks),
  });
  return withChecks(
    {
      ...row,
      before: {
        weeks: compared.length,
        min: compared.length ? Math.min(...compared) : 0,
        max: compared.length ? Math.max(...compared) : 0,
      },
      weekly: sources,
      steady: levelOf(fromKnownOutlets(reports.counted, ctx.newSources(0)), ctx).sources,
      ...(highestIn >= MIN_HIGHEST ? { highestIn } : {}),
    },
    checks,
  );
}
