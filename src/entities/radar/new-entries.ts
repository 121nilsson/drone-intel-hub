import { isImported } from "@/entities/briefing/reference";
import { catalogNames } from "@/entities/drone/catalog-names";
import { inCatalogueScope } from "@/entities/drone/headline-count";
import { phoneticKey } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";
import { checksOfNew, withChecks, type Check } from "./checks";
import type { ListContext } from "./most-reported";
import { nearestName, type NearName } from "./nearest-name";
import { splitByLevel } from "./read";
import type { RadarPost } from "./record";
import { outletsOf } from "./reports";
import { reportedIn, type Reported } from "./row";
import { COMPARED_WEEKS } from "./strip";
import { weekOf, weeksEnd } from "./weeks";

/**
 * Entries first reported in the week that several outlets name, and names that wait without an
 * entry. No baseline is claimed: a new name has no usual level. The names are not the week's alone:
 * one gets an entry almost as soon as a second outlet has it, so a week has none, and the whole time
 * the radar reads had four on 2026-12-31.
 */

/** Outlets that must name a new entry. At two, a week has had 50 and more. */
export const MIN_OUTLETS_ENTRY = 3;
/** And a name with no entry: the Queue makes an entry of most names before a third outlet has it. */
export const MIN_OUTLETS_NAME = 2;
/** Rows shown of each list. */
export const MAX_NEW = 15;

export interface NewEntryRow extends Reported {
  createdAt: string;
  /** Another entry its name is close to: it may be the same system under another spelling. */
  near?: NearName;
  checks: Check[];
}

export interface NewNameRow extends Reported {
  near?: NearName;
}

export interface NewEntries {
  entries: NewEntryRow[];
  /** Entries over the bar, shown or not. */
  over: number;
  /** Entries over the bar that are not the catalogue's subject (a fighter, a tank), not shown. */
  outside: number;
  /** Names without an entry, over every week read and the days since. */
  names: NewNameRow[];
}

/**
 * How many entries made from a report have a Wikidata item we know of: what a lead over Wikidata could
 * be counted on. The lead itself needs the day the item was created, which nothing here stores.
 */
export interface KnownToWikidata {
  weeks: number;
  entries: number;
  /** Absent when the stored answers from Wikidata could not be read. */
  matched?: number;
}

/** A name read in a post and still without an entry (the Queue). */
export interface QueuedName {
  name: string;
  postId: string;
}

/** An entry made in the week from a report, not one that the reference import brought in. */
const madeIn = (d: Drone, week: number, end: number) =>
  !d.mergedInto && !isImported(d) && weekOf(Date.parse(d.createdAt), end) === week;

/** The new entries over the bar in a week, whatever they are. */
export function newSystems(ctx: ListContext, week: number): Drone[] {
  const end = weeksEnd(ctx.now);
  return ctx.view.filter(
    (d) =>
      madeIn(d, week, end) &&
      outletsOf(ctx.reports.of(d.id, week).counted).length >= MIN_OUTLETS_ENTRY,
  );
}

const byLevel = (a: Reported, b: Reported) =>
  b.level.sources - a.level.sources ||
  b.level.outlets - a.level.outlets ||
  b.level.posts - a.level.posts ||
  a.name.localeCompare(b.name);

/** In steps: a name is held against every name of the catalogue. */
export function* newEntries(
  ctx: ListContext,
  posts: readonly RadarPost[],
  queued: readonly QueuedName[],
): Generator<void, NewEntries> {
  const over = newSystems(ctx, 0);
  const shown = over.filter(inCatalogueScope);
  const entries: NewEntryRow[] = [];
  for (const d of shown) {
    entries.push(entryRow(d, ctx));
    yield;
  }
  return {
    entries: entries.sort(byLevel).slice(0, MAX_NEW),
    over: shown.length,
    outside: over.length - shown.length,
    names: namesWithoutEntry(ctx, posts, queued),
  };
}

/** `matched`: entries that a stored answer from Wikidata is about, by the id they have now. */
export function knownToWikidata(
  ctx: ListContext,
  matched: ReadonlySet<string> | undefined,
): KnownToWikidata {
  const end = weeksEnd(ctx.now);
  const weeks = Math.min(COMPARED_WEEKS, ctx.earlierWeeks) + 1;
  const made = ctx.view.filter(
    (d) =>
      inCatalogueScope(d) &&
      Array.from({ length: weeks }, (_, w) => w).some((w) => madeIn(d, w, end)),
  );
  return {
    weeks,
    entries: made.length,
    ...(matched
      ? { matched: made.filter((d) => d.reference?.wikidataId || matched.has(d.id)).length }
      : {}),
  };
}

function entryRow(d: Drone, ctx: ListContext): NewEntryRow {
  const reports = ctx.reports.of(d.id, 0);
  const row = reportedIn({ id: d.id, name: d.name }, reports, ctx, d);
  const near = nearestName(
    catalogNames(d),
    ctx.view.filter((o) => o.id !== d.id),
  );
  return withChecks(
    { ...row, createdAt: d.createdAt, ...(near ? { near } : {}) },
    checksOfNew({
      reports,
      level: row.level,
      system: d,
      named: ctx.reports.named,
      newOutlets: ctx.reports.newOutlets(0),
    }),
  );
}

function namesWithoutEntry(
  ctx: ListContext,
  posts: readonly RadarPost[],
  queued: readonly QueuedName[],
): NewNameRow[] {
  const known = new Set(ctx.view.flatMap((d) => catalogNames(d).map(phoneticKey)));
  const analysed = new Map(posts.filter((p) => p.status === "processed").map((p) => [p.postId, p]));
  const names = new Map<string, { name: string; posts: Map<string, RadarPost> }>();
  for (const q of queued) {
    const post = analysed.get(q.postId);
    const key = phoneticKey(q.name);
    if (!post || !key || known.has(key)) continue;
    const held = names.get(key) ?? { name: q.name, posts: new Map() };
    held.posts.set(post.postId, post);
    names.set(key, held);
  }
  return [...names]
    .map(([key, n]) => {
      const { counted, beside } = splitByLevel([...n.posts.values()]);
      return reportedIn({ id: key, name: n.name }, { counted, matched: [], beside }, ctx);
    })
    .filter((r) => r.level.outlets >= MIN_OUTLETS_NAME)
    .sort(byLevel)
    .slice(0, MAX_NEW)
    .map((row) => {
      // Held against every name of the catalogue, so only for the few that are shown: over the
      // thousand that wait it held the server for half a minute.
      const near = nearestName([row.name], ctx.view);
      return { ...row, ...(near ? { near } : {}) };
    });
}
