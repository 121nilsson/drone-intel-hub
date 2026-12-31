import { catalogueView } from "@/entities/drone/identity-group";
import { inCatalogueScope } from "@/entities/drone/headline-count";
import { isImported } from "@/entities/briefing/reference";
import type { Drone } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import { finish } from "@/lib/steps";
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
import { COMPARED_WEEKS, EARLIER_WEEKS, collectionStrip, type Strip } from "./strip";
import { WEEK_MS, weekDays, weekOf, weeksEnd } from "./weeks";

/**
 * One night's result: everything the Radar page shows, computed once by `radar:scan` and stored. The
 * page only reads it. Pure.
 */

/** Raised when the stored shape changes: a night of another version is not drawn. */
export const RESULT_VERSION = 1;

export interface RadarResult {
  version: typeof RESULT_VERSION;
  /** The newest week, both days in it. */
  week: { from: string; to: string };
  strip: Strip;
  newEntries: NewEntries;
  mostReported: MostReported;
  gaps: Gaps;
  promises: Promised[];
  /**
   * How many rows each rule gives in each week, the newest first: a workload, not an error rate.
   * `reported` counts every system over the bar, not the ones shown.
   */
  rows: { from: string; entries: number; reported: number }[];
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
}

/** Posts collected before this are in no number of a result computed at `now`. */
export const recordedSince = (now: number): string =>
  new Date(weeksEnd(now) - (EARLIER_WEEKS + 1) * WEEK_MS).toISOString();

/** For any week, the sources with a post in it and none in the four weeks before it. */
function newSourcesOf(posts: readonly RadarPost[], end: number) {
  const weeks = new Map<number, Set<string>>();
  for (const p of posts) {
    if (p.ownSearch) continue;
    const week = weekOf(Date.parse(p.collectedAt), end);
    weeks.set(week, (weeks.get(week) ?? new Set()).add(p.sourceId));
  }
  return (week: number): Set<string> => {
    const before = Array.from({ length: COMPARED_WEEKS }, (_, i) => weeks.get(week + i + 1));
    return new Set([...(weeks.get(week) ?? [])].filter((id) => !before.some((of) => of?.has(id))));
  };
}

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
    newSources: newSourcesOf(recorded.posts, end),
  };
  yield;
  const entries = yield* newEntries(ctx, recorded.posts, input.queued);
  yield;
  const most = mostReported(ctx);
  yield;
  const gaps = gapsOfTheWeek(ctx, input.searches);
  yield;
  const rows: RadarResult["rows"] = [];
  for (const [week, { from }] of strip.weeks.entries()) {
    rows.push({
      from,
      entries: newSystems(ctx, week).filter(inCatalogueScope).length,
      reported: reportedSystems(ctx, week).length,
    });
    yield;
  }
  const publishedAt = new Map(
    recorded.posts.flatMap((p) => (p.publishedAt ? [[p.postId, p.publishedAt] as const] : [])),
  );
  return {
    version: RESULT_VERSION,
    week: weekDays(0, end),
    strip,
    newEntries: entries,
    mostReported: most,
    gaps,
    promises: yield* promises({
      now,
      view,
      sources: input.sources,
      recordedWeeks: strip.recordedWeeks,
      publishedAt,
    }),
    rows,
    networks: networks ? "read" : "unread",
  };
}

export const radarResult = (input: RadarInput): RadarResult => finish(radarSteps(input));

/** A stored result, or null when it is not one this code can draw. */
export function readRadarResult(raw: unknown): RadarResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<Record<keyof RadarResult, unknown>>;
  if (r.version !== RESULT_VERSION) return null;
  const parts = [r.week, r.strip, r.newEntries, r.mostReported, r.gaps];
  if (!parts.every((p) => p && typeof p === "object")) return null;
  if (!Array.isArray(r.promises) || !Array.isArray(r.rows)) return null;
  return raw as RadarResult;
}
