import { canonicalId, catalogueView } from "@/entities/drone/identity-group";
import { inCatalogueScope } from "@/entities/drone/headline-count";
import { isImported } from "@/entities/briefing/reference";
import type { Drone } from "@/entities/drone/types";
import type { StoredTaxonomyTerm, TaxonomyCandidate } from "@/entities/normalization/taxonomy";
import type { MonitoredSource } from "@/entities/source/types";
import { finish } from "@/lib/steps";
import { figures, type Figures, type ShownFigure } from "./figures";
import { firsts, type Firsts, type OperatorReading } from "./firsts";
import { gapsOfTheWeek, type FigureSearches, type Gaps } from "./gaps";
import { whoSays, type WhoSays } from "./maker";
import {
  mostReported,
  reportedSystems,
  type ListContext,
  type MostReported,
} from "./most-reported";
import {
  knownToWikidata,
  newEntries,
  newSystems,
  type NewEntries,
  type QueuedName,
} from "./new-entries";
import { newTerms, type NewTerms } from "./new-terms";
import { promises, type Promised } from "./promises";
import type { RadarMention, RadarPost } from "./record";
import { weekReports, type PostFacts } from "./reports";
import { copiesOf } from "./row";
import { spreading, type Spreading } from "./spreading";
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
export const RESULT_VERSION = 3;

/**
 * What a night can lack because its read failed, each costing its own list and nothing else: the names
 * that wait in the Queue, the users that readings name, what became of the figures shown before, the
 * technical terms, the entries Wikidata knows, and what the gap search has done.
 */
export const OPTIONAL_READS = ["names", "users", "proof", "terms", "wikidata", "searches"] as const;
export type OptionalRead = (typeof OPTIONAL_READS)[number];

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
  whoSays: WhoSays;
  /** Absent until eight weeks of parts are kept with their post; `newTerms` is there until then. */
  spreading?: Spreading;
  newTerms?: NewTerms;
  gaps: Gaps;
  promises: Promised[];
  /**
   * How many rows each rule gives in each week, the newest first: a workload, not an error rate.
   * `reported` counts every system over the bar, not the ones shown. `firsts` are strikes, deliveries
   * and productions, `users` the systems with a first foreign user and none of those.
   */
  rows: {
    from: string;
    entries: number;
    reported: number;
    firsts: number;
    users: number;
    figures: number;
  }[];
  /** Whose lists are empty because they could not be read, and not because there was nothing. */
  unread: OptionalRead[];
  /** Whether outlets known to carry each other's text could be told apart when sources were counted. */
  networks: "read" | "unread";
}

export interface RadarInput {
  now: number;
  recorded: { posts: readonly RadarPost[]; mentions: readonly RadarMention[] };
  facts: ReadonlyMap<string, PostFacts>;
  /** The stored catalogue, merged-away entries included. */
  stored: readonly Drone[];
  /** Here and below, undefined is a read that failed (`OPTIONAL_READS`). */
  queued: readonly QueuedName[] | undefined;
  sources: readonly MonitoredSource[];
  waiting: Strip["waiting"];
  /** The gate version in force. */
  gate: string;
  /** When the first row of all was recorded. */
  began: string;
  networks?: ReadonlyMap<string, string> | undefined;
  searches: FigureSearches | undefined;
  /** What each reading filed on an entry says of its users. */
  operators: readonly OperatorReading[] | undefined;
  /** The figures earlier nights listed. */
  shown: readonly ShownFigure[] | undefined;
  terms:
    | { taxonomies: readonly StoredTaxonomyTerm[]; candidates: readonly TaxonomyCandidate[] }
    | undefined;
  /** Entries that a stored answer from Wikidata is about. */
  wikidata: readonly string[] | undefined;
}

const INPUT_OF = {
  names: "queued",
  users: "operators",
  proof: "shown",
  terms: "terms",
  wikidata: "wikidata",
  searches: "searches",
} as const satisfies Record<OptionalRead, keyof RadarInput>;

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
  const byId = new Map(stored.map((d) => [d.id, d]));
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
  const entries = yield* newEntries(ctx, recorded.posts, input.queued ?? []);
  yield;
  const most = mostReported(ctx);
  yield;
  const usual = yield* moreThanUsual(ctx, strip.weeks);
  yield;
  const first = yield* firsts(ctx, recorded.posts, stored, input.operators ?? []);
  yield;
  const publishedAt = new Map(
    recorded.posts.flatMap((p) => (p.publishedAt ? [[p.postId, p.publishedAt] as const] : [])),
  );
  const figure = yield* figures({ now, view, publishedAt, shown: input.shown ?? [] });
  yield;
  const said = yield* whoSays({ view, sources: input.sources, publishedAt, networks });
  yield;
  const spreads = yield* spreading(ctx, recorded.posts);
  yield;
  const gaps: Gaps = input.searches
    ? gapsOfTheWeek(ctx, input.searches)
    : { rows: [], over: 0, attention: [] };
  yield;
  const wikidata = knownToWikidata(
    ctx,
    input.wikidata && new Set(input.wikidata.map((id) => canonicalId(id, byId))),
  );
  const rows: RadarResult["rows"] = [];
  for (const [week, { from }] of strip.weeks.entries()) {
    const { events, users } = first.perWeek(week);
    rows.push({
      from,
      entries: newSystems(ctx, week).filter(inCatalogueScope).length,
      reported: reportedSystems(ctx, week).length,
      firsts: events,
      users,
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
    whoSays: said,
    ...(spreads
      ? { spreading: spreads }
      : input.terms
        ? { newTerms: newTerms({ now, view, ...input.terms, networks }) }
        : {}),
    gaps,
    promises: promises({ now, strip, known: said.known, wikidata, judged: !!usual }),
    rows,
    unread: OPTIONAL_READS.filter((r) => input[INPUT_OF[r]] === undefined),
    networks: networks ? "read" : "unread",
  };
}

export const radarResult = (input: RadarInput): RadarResult => finish(radarSteps(input));
