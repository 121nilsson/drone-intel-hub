import { catalogueView } from "@/entities/drone/identity-group";
import { inCatalogueScope } from "@/entities/drone/headline-count";
import { isImported } from "@/entities/briefing/reference";
import type { Drone } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import { finish } from "@/lib/steps";
import { figures, type Figures, type ShownFigure } from "./figures";
import { firsts, type Firsts, type OperatorReading } from "./firsts";
import { gapsOfTheWeek, type FigureSearches, type Gaps } from "./gaps";
import {
  mostReported,
  reportedSystems,
  type ListContext,
  type MostReported,
} from "./most-reported";
import { newEntries, newSystems, type NewEntries, type QueuedName } from "./new-entries";
import { promises, type Promised } from "./promises";
import type { RadarMention, RadarPost } from "./record";
import { weekReports, type PostFacts } from "./reports";
import { copiesOf } from "./row";
import { EARLIER_WEEKS, collectionStrip, type Strip } from "./strip";
import { moreThanUsual, type MoreThanUsual } from "./usual";
import { WEEK_MS, weekDays, weeksEnd } from "./weeks";

/**
 * One night's result: everything the Radar page shows, computed once by `radar:scan` and stored. The
 * page only reads it. Pure.
 */

/**
 * Raised when the stored shape changes: a night of another version is not drawn. A test holds it to
 * the shape, and stored-result.ts reads a night back.
 */
export const RESULT_VERSION = 2;

export interface RadarResult {
  version: typeof RESULT_VERSION;
  /** The newest week, both days in it. */
  week: { from: string; to: string };
  strip: Strip;
  newEntries: NewEntries;
  /** Absent until the weeks a verdict needs are recorded; `promises` says how far they have come. */
  moreThanUsual?: MoreThanUsual;
  mostReported: MostReported;
  firsts: Firsts;
  figures: Figures;
  gaps: Gaps;
  promises: Promised[];
  /**
   * How many rows each rule gives in each week, the newest first: a workload, not an error rate.
   * `reported` counts every system over the bar, not the ones shown.
   */
  rows: { from: string; entries: number; reported: number; firsts: number; figures: number }[];
  /** Whether outlets known to carry each other's text could be told apart when sources were counted. */
  networks: "read" | "unread";
}

export interface RadarInput {
  now: number;
  recorded: { posts: readonly RadarPost[]; mentions: readonly RadarMention[] };
  facts: ReadonlyMap<string, PostFacts>;
  /** The stored catalogue, merged-away entries included. */
  stored: readonly Drone[];
  queued: readonly QueuedName[];
  sources: readonly MonitoredSource[];
  waiting: Strip["waiting"];
  /** The gate version in force. */
  gate: string;
  /** When the first row of all was recorded. */
  began: string;
  networks?: ReadonlyMap<string, string> | undefined;
  searches: FigureSearches;
  /** What each reading filed on an entry says of its users. */
  operators: readonly OperatorReading[];
  /** The figures earlier nights listed. */
  shown: readonly ShownFigure[];
}

/** Posts collected before this are in no number of a result computed at `now`. */
export const recordedSince = (now: number): string =>
  new Date(weeksEnd(now) - (EARLIER_WEEKS + 1) * WEEK_MS).toISOString();

/**
 * The result in steps, for a server that must answer others in between: each `yield` ends one that
 * may take a while. `radarResult` takes them all at once.
 */
export function* radarSteps(input: RadarInput): Generator<void, RadarResult> {
  const { now, recorded, facts, stored, networks } = input;
  const end = weeksEnd(now);
  const view = catalogueView([...stored]);
  const strip = collectionStrip({
    now,
    posts: recorded.posts,
    facts,
    createdAt: view.filter((d) => !d.mergedInto && !isImported(d)).map((d) => d.createdAt),
    sources: input.sources,
    waiting: input.waiting,
    gate: input.gate,
    began: input.began,
  });
  yield;
  const ctx: ListContext = {
    now,
    reports: weekReports(recorded, stored, now),
    view,
    facts,
    networks,
    copies: copiesOf(recorded.posts),
    earlierWeeks: strip.weeks.length - 1,
  };
  yield;
  const entries = yield* newEntries(ctx, recorded.posts, input.queued);
  yield;
  const most = mostReported(ctx);
  yield;
  const usual = yield* moreThanUsual(ctx, strip.weeks);
  yield;
  const first = yield* firsts(ctx, recorded.posts, stored, input.operators);
  yield;
  const publishedAt = new Map(
    recorded.posts.flatMap((p) => (p.publishedAt ? [[p.postId, p.publishedAt] as const] : [])),
  );
  const figure = yield* figures({ now, view, publishedAt, shown: input.shown });
  yield;
  const gaps = gapsOfTheWeek(ctx, input.searches);
  yield;
  const rows: RadarResult["rows"] = [];
  for (const [week, { from }] of strip.weeks.entries()) {
    rows.push({
      from,
      entries: newSystems(ctx, week).filter(inCatalogueScope).length,
      reported: reportedSystems(ctx, week).length,
      firsts: first.perWeek(week),
      figures: figure.perWeek(week),
    });
    yield;
  }
  return {
    version: RESULT_VERSION,
    week: weekDays(0, end),
    strip,
    newEntries: entries,
    ...(usual ? { moreThanUsual: usual } : {}),
    mostReported: most,
    firsts: first.list,
    figures: figure.list,
    gaps,
    promises: promises({ now, view, sources: input.sources, strip, judged: !!usual }),
    rows,
    networks: networks ? "read" : "unread",
  };
}

export const radarResult = (input: RadarInput): RadarResult => finish(radarSteps(input));
