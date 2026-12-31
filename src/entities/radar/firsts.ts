import { isAhead } from "@/entities/drone/event-rows";
import { inCatalogueScope } from "@/entities/drone/headline-count";
import { canonicalId } from "@/entities/drone/identity-group";
import { operatorsFor } from "@/entities/drone/operator-audit";
import type { Drone, Extraction, ReportedEvent, ReportedEventKind } from "@/entities/drone/types";
import { checksOfNew, withChecks, type Check } from "./checks";
import type { ListContext } from "./most-reported";
import { splitByLevel } from "./read";
import type { RadarPost } from "./record";
import { separateSources } from "./reports";
import { reportedIn, type Reported } from "./row";
import { utcDay, weekOf, weeksEnd } from "./weeks";

/**
 * Firsts: a strike, a delivery or a production told of a system that in the weeks before we had only
 * read was unveiled or tested, and a first user outside a system's own country. Each is the first we have read of, never the
 * first there was. One counts when two separate outlets followed live have stated it, and it stands in
 * the week the second one's post was collected. Pure.
 */

export type FirstKind = "strike" | "delivery" | "production" | "user_abroad";

const LATER = ["strike", "delivery", "production"] as const;
const BEFORE_USE: ReadonlySet<ReportedEventKind> = new Set(["unveiling", "test"]);
/** Separate outlets that must state a first. */
export const MIN_OUTLETS_FIRST = 2;
export const MAX_FIRSTS = 15;

/** A system has a new status (used, delivered, made), or only a user nobody had named before. */
export const isStatusFirst = ({ firsts }: Pick<FirstRow, "firsts">): boolean =>
  firsts.some((f) => f.kind !== "user_abroad");
/** Events have been read since this day. */
export const EVENTS_SINCE = "2026-12-11";

export interface First {
  kind: FirstKind;
  /** The countries, ISO2, for a user abroad. */
  countries: string[];
  /** When it happened, as far as a report dates it: a day, a month or a year. */
  date?: string;
  /** What had been read of before: the kinds of event. Empty for a user abroad. */
  before: ReportedEventKind[];
}

export interface FirstRow extends Reported {
  firsts: First[];
  checks: Check[];
}

export interface Firsts {
  rows: FirstRow[];
  /** Systems with a first in the week, shown or not. */
  over: number;
  /** Systems with one that a single outlet, or posts not followed live, stated in the week. */
  single: number;
  /** Systems whose events so far are only unveilings and tests: where a first can come. */
  waiting: number;
  since: string;
}

/** What one reading filed on an entry says of its users. */
export interface OperatorReading {
  postId: string;
  /** The entry as it was filed: it may have been merged since. */
  subject: string;
  reading: Pick<Extraction, "name" | "matchId" | "operators" | "systemExtractions" | "metadata">;
}

/** One thing a system may have a first of, with the posts that state it, the earliest first. */
interface Told {
  first: First;
  posts: RadarPost[];
  /** The events that state it, for the check on how long ago they were. */
  events: ReportedEvent[];
}

/**
 * When a post was collected. One that is not among the recorded ones is older than every week read, or
 * its row is missing: either way it was read before.
 */
type CollectedAt = (postId: string) => string;

/**
 * The first strike, delivery and production of a system that was only unveiled or tested in the events
 * read in earlier weeks, of which there must be some. By week, since one story often tells of several
 * at once.
 */
function firstEvents(
  d: Drone,
  at: CollectedAt,
  byId: ReadonlyMap<string, RadarPost>,
  now: number,
): Told[] {
  const end = weeksEnd(now);
  const today = utcDay(now);
  const told = (d.reportedEvents ?? [])
    .filter((e) => e.kind !== "other" && !isAhead(e, today))
    .flatMap((event) =>
      event.sources.flatMap((s) =>
        s.sourceId ? [{ event, postId: s.sourceId, at: at(s.sourceId) }] : [],
      ),
    )
    .map((t) => ({ ...t, week: t.at ? weekOf(Date.parse(t.at), end) : Infinity }))
    .sort((a, b) => a.at.localeCompare(b.at));
  return LATER.flatMap((kind): Told[] => {
    const mine = told.filter((t) => t.event.kind === kind);
    if (!mine.length) return [];
    const before = told.filter((t) => t.week > mine[0]!.week);
    if (!before.length || !before.every((t) => BEFORE_USE.has(t.event.kind))) return [];
    const events = [...new Set(mine.map((t) => t.event))];
    const [date] = events.flatMap((e) => (e.date ? [e.date] : [])).sort();
    return [
      {
        first: {
          kind,
          countries: [],
          ...(date ? { date } : {}),
          before: [...new Set(before.map((t) => t.event.kind))].sort(),
        },
        posts: postsOf(mine, byId),
        events,
      },
    ];
  });
}

const postsOf = (told: readonly { postId: string }[], byId: ReadonlyMap<string, RadarPost>) =>
  [...new Set(told.map((t) => t.postId))].flatMap((id) => byId.get(id) ?? []);

/** The Soviet Union's systems are Russia's as far as "abroad" goes. */
const homeOf = (code: string) => (code === "SU" ? "RU" : code);

interface NamedUser {
  country: string;
  postId: string;
  at: string;
}

/**
 * The first users outside a system's own country, for one whose posts had named only its own country
 * as user. Users the entry has from elsewhere, such as a reference, were known before.
 */
function firstAbroad(
  d: Drone,
  named: readonly NamedUser[],
  byId: ReadonlyMap<string, RadarPost>,
): Told | undefined {
  if (!d.origin || d.origin === "??") return undefined;
  const isHome = (c: string) => homeOf(c) === homeOf(d.origin);
  // Only users the entry still has: one that was corrected since is no first.
  const users = named
    .filter((u) => d.operators.includes(u.country))
    .sort((a, b) => a.at.localeCompare(b.at));
  const abroad = users.filter((u) => !isHome(u.country));
  const turn = abroad[0];
  if (!turn || !users.some((u) => isHome(u.country) && u.at < turn.at)) return undefined;
  const said = new Set(abroad.map((u) => u.country));
  if (d.operators.some((c) => !isHome(c) && !said.has(c))) return undefined;
  // Those of the same day are first together: a post often names them in one sentence.
  const day = turn.at.slice(0, 10);
  const countries = [
    ...new Set(abroad.filter((u) => u.at.slice(0, 10) === day).map((u) => u.country)),
  ].sort();
  return {
    first: { kind: "user_abroad", countries, before: [] },
    posts: postsOf(
      abroad.filter((u) => countries.includes(u.country)),
      byId,
    ),
    events: [],
  };
}

/** Systems read in one step. */
const STEP_SYSTEMS = 200;

/** Systems with a first in one week, each in one of the two: they say different things. */
export interface FirstsOfWeek {
  events: number;
  users: number;
}

export function* firsts(
  ctx: ListContext,
  recorded: readonly RadarPost[],
  stored: readonly Drone[],
  readings: readonly OperatorReading[],
): Generator<void, { list: Firsts; perWeek: (week: number) => FirstsOfWeek }> {
  const end = weeksEnd(ctx.now);
  const byId = new Map(recorded.map((p) => [p.postId, p]));
  const at: CollectedAt = (id) => byId.get(id)?.collectedAt ?? "";
  const storedById = new Map(stored.map((d) => [d.id, d]));
  const users = new Map<string, NamedUser[]>();
  for (const [i, { postId, subject, reading }] of readings.entries()) {
    if (i % 5_000 === 4_999) yield;
    const id = canonicalId(subject, storedById);
    const d = storedById.get(id);
    if (!d) continue;
    const of = operatorsFor(reading as Extraction, d);
    if (!of.length) continue;
    const list = users.get(id) ?? [];
    users.set(id, list);
    for (const country of new Set(of)) list.push({ country, postId, at: at(postId) });
  }
  yield;

  const found: { d: Drone; week: number; told: Told[] }[] = [];
  let single = 0;
  let waiting = 0;
  for (const [i, d] of ctx.view.entries()) {
    if (i % STEP_SYSTEMS === STEP_SYSTEMS - 1) yield;
    if (!inCatalogueScope(d)) continue;
    const kinds = (d.reportedEvents ?? []).map((e) => e.kind).filter((k) => k !== "other");
    if (kinds.length && kinds.every((k) => BEFORE_USE.has(k))) waiting++;
    const abroad = firstAbroad(d, users.get(d.id) ?? [], byId);
    const all = [...firstEvents(d, at, byId, ctx.now), ...(abroad ? [abroad] : [])];
    const byWeek = new Map<number, Told[]>();
    let alone = false;
    for (const told of all) {
      const live = splitByLevel(told.posts.filter((p) => p.status === "processed")).counted;
      // The post that brought the second separate outlet.
      const second = live.findIndex(
        (_, n) => separateSources(live.slice(0, n + 1), ctx).length >= MIN_OUTLETS_FIRST,
      );
      const week = weekOf(Date.parse((live[second] ?? told.posts[0])?.collectedAt ?? ""), end);
      if (second >= 0) byWeek.set(week, [...(byWeek.get(week) ?? []), told]);
      else if (week === 0) alone = true;
    }
    for (const [week, told] of byWeek) found.push({ d, week, told });
    if (alone && !byWeek.has(0)) single++;
  }
  yield;

  const rows = found.filter((f) => f.week === 0).map(({ d, told }) => rowOf(d, told, ctx, end));
  rows.sort(
    (a, b) =>
      Number(isStatusFirst(b)) - Number(isStatusFirst(a)) ||
      b.level.sources - a.level.sources ||
      b.level.posts - a.level.posts ||
      a.name.localeCompare(b.name),
  );
  return {
    list: {
      rows: rows.slice(0, MAX_FIRSTS),
      over: rows.length,
      single,
      waiting,
      since: EVENTS_SINCE,
    },
    perWeek: (week) => {
      const of = found.filter((f) => f.week === week);
      const events = of.filter((f) => isStatusFirst({ firsts: f.told.map((t) => t.first) })).length;
      return { events, users: of.length - events };
    },
  };
}

/** The row counts the posts that state the first, not every post of the week on the system. */
function rowOf(d: Drone, told: readonly Told[], ctx: ListContext, end: number): FirstRow {
  // One in the days after the week is not in it.
  const posts = [...new Set(told.flatMap((t) => t.posts))].filter(
    (p) => p.status === "processed" && weekOf(Date.parse(p.collectedAt), end) >= 0,
  );
  const reports = { ...splitByLevel(posts), matched: [] };
  const system = { reportedEvents: told.flatMap((t) => t.events) };
  const row = reportedIn({ id: d.id, name: d.name }, reports, ctx, system);
  const checks = checksOfNew({
    reports,
    level: row.level,
    system,
    named: ctx.reports.named,
    newOutlets: ctx.reports.newOutlets(0),
  });
  return withChecks({ ...row, firsts: told.map((t) => t.first) }, checks);
}
