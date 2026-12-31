import { inCatalogueScope } from "@/entities/drone/headline-count";
import type { Drone } from "@/entities/drone/types";
import { checksOfReported, type Check } from "./checks";
import { levelOf, type WeekReports } from "./reports";
import { reportedIn, type Reported, type RowContext } from "./row";
import { COMPARED_WEEKS } from "./strip";
import { WEEK_MS, weeksEnd } from "./weeks";

/**
 * Which systems most sources reported in the week, with the weeks before beside. A table without a
 * verdict: "more than usual" waits for eight weeks recorded under one gate.
 */

/** Separate sources a system needs to be in the table. */
export const MIN_SOURCES = 3;
/** Rows shown: a week has had up to a hundred systems over the bar. */
export const MAX_REPORTED = 15;
/** Earlier weeks a week must be above before "highest in n weeks" is said. */
const MIN_HIGHEST = 4;

export interface ReportedRow extends Reported {
  /**
   * Separate sources a week over the weeks compared with. `weeks` is fewer than four for an entry
   * made since they began, which could not be reported in all of them.
   */
  before: { weeks: number; min: number; max: number };
  /** So many weeks before this one, in a row, had fewer separate sources each. */
  highestIn?: number;
  checks: Check[];
}

export interface MostReported {
  rows: ReportedRow[];
  /** Systems over the bar in the week, shown or not. */
  over: number;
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
  return { rows: rows.slice(0, MAX_REPORTED), over: systems.length };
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
  const weeks = Math.min(COMPARED_WEEKS, ctx.earlierWeeks);
  return {
    ...row,
    before: {
      weeks: compared.length,
      min: compared.length ? Math.min(...compared) : 0,
      max: compared.length ? Math.max(...compared) : 0,
    },
    ...(highestIn >= MIN_HIGHEST ? { highestIn } : {}),
    checks: checksOfReported({
      reports,
      level: row.level,
      system: d,
      named: ctx.reports.named,
      newSources: ctx.newSources(0),
      stream: ctx.reports.stream(0),
      compared: compared.map((_, i) => ({
        stream: ctx.reports.stream(i + 1),
        posts: earlier[i]!.length,
      })),
      weeks,
    }),
  };
}
