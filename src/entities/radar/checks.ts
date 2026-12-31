import type { Drone } from "@/entities/drone/types";
import type { RadarPost } from "./record";
import { fromKnownOutlets, outletsOf, type Level, type Reports } from "./reports";
import { eventDay, eventsIn, type Reported } from "./row";
import { DAY_MS } from "./weeks";

/**
 * What else could explain a row. Three values and never "ruled out": "explains" for a part of the
 * row (n of m), "not_seen" in what was looked at (m), and "cannot_tell", which is also what a check
 * says when the field it needs is missing.
 */

export type CheckId =
  /** Outlets that had given nothing in the weeks compared with. */
  | "more_sources"
  /** It has more posts than before because more was read: its share of what was read did not rise. */
  | "more_volume"
  /** Outlets that count as one with another of them (`groupVoices`). */
  | "one_voice"
  /** Every outlet speaks for the same side. */
  | "one_side"
  /** Our own search fetched a post on it before anybody else named it. */
  | "own_search"
  /** The entry is younger than the weeks compared with. */
  | "new_in_catalogue"
  /** Posts that name five systems or more. */
  | "roundup"
  /** Posts about something that happened long before. */
  | "look_back"
  | "identity_change"
  | "handout";

/** What a number of a check counts, for the sentence around it. */
export type CheckUnit = "sources" | "outlets" | "posts" | "weeks";

/** Why a check cannot be answered. */
export type CannotTell =
  "no_weeks" | "sides_unknown" | "no_dated_event" | "not_read" | "pictures_unread";

/** How many of the posts that count in the lists were on one system. */
export interface Share {
  posts: number;
  of: number;
}

type CannotTellCheck = { value: "cannot_tell"; why: CannotTell; n?: number; m?: number };

/** The week's share held against that of the weeks before taken together, whatever came of it. */
export type VolumeCheck = { id: "more_volume" } & (
  | { value: "explains" | "not_seen"; now: Share; before: Share & { weeks: number } }
  | CannotTellCheck
);

export type Check =
  | VolumeCheck
  | ({ id: Exclude<CheckId, "more_volume"> } & (
      | { value: "explains"; n: number; m: number; unit: CheckUnit }
      | { value: "not_seen"; m: number; unit: CheckUnit }
      | CannotTellCheck
    ));

/** How much of a row a check explains, 0 to 1. */
export const explained = (c: Check): number =>
  c.value !== "explains" ? 0 : c.id === "more_volume" ? 1 : c.n / c.m;

/** A post that names this many systems is a round-up. */
export const ROUNDUP_SYSTEMS = 5;
/** An event dated this long before its post was collected is one looked back on. */
const LOOK_BACK_MS = 28 * DAY_MS;

const share = (
  id: Exclude<CheckId, "more_volume">,
  unit: CheckUnit,
  n: number,
  m: number,
): Check => (n > 0 ? { id, value: "explains", n, m, unit } : { id, value: "not_seen", m, unit });

function oneSide(posts: readonly RadarPost[]): Check {
  const side = new Map(posts.map((p) => [p.outlet, p.alignment]));
  const known = [...side.values()].filter((a): a is string => !!a);
  const sides = new Set(known);
  const m = side.size;
  // "independent" is no side: two such outlets are not one voice.
  if (sides.size > 1 || sides.has("independent"))
    return { id: "one_side", value: "not_seen", m: known.length, unit: "outlets" };
  if (known.length < m)
    return { id: "one_side", value: "cannot_tell", why: "sides_unknown", n: known.length, m };
  return share("one_side", "outlets", m > 1 ? m : 0, m);
}

function lookBack(system: Pick<Drone, "reportedEvents">, posts: readonly RadarPost[]): Check {
  const collected = new Map(posts.map((p) => [p.postId, Date.parse(p.collectedAt)]));
  const dated = new Set<string>();
  const old = new Set<string>();
  const recent = new Set<string>();
  for (const { event, posts: of } of eventsIn(system.reportedEvents, posts)) {
    const day = eventDay(event);
    if (day === undefined) continue;
    for (const id of of) {
      dated.add(id);
      (collected.get(id)! - day > LOOK_BACK_MS ? old : recent).add(id);
    }
  }
  if (!dated.size) return { id: "look_back", value: "cannot_tell", why: "no_dated_event" };
  // A post that also tells of something recent is news, whatever it recalls.
  const only = [...old].filter((id) => !recent.has(id)).length;
  return share("look_back", "posts", only, dated.size);
}

export interface CheckInput {
  reports: Reports;
  level: Level;
  system: Pick<Drone, "reportedEvents">;
  /** How many systems a post names. */
  named(postId: string): number;
}

/** The checks that need no other week. */
function checksOfTheWeek({ reports, level, system, named }: CheckInput): Check[] {
  const { counted } = reports;
  return [
    share("one_voice", "outlets", level.outlets - level.sources, level.outlets),
    oneSide(counted),
    share(
      "roundup",
      "posts",
      counted.filter((p) => named(p.postId) >= ROUNDUP_SYSTEMS).length,
      counted.length,
    ),
    lookBack(system, counted),
    { id: "identity_change", value: "cannot_tell", why: "not_read" },
    { id: "handout", value: "cannot_tell", why: "pictures_unread" },
  ];
}

/** For an entry first reported in the week: there is no earlier level to explain a rise from. */
export function checksOfNew(input: CheckInput & { newSources: ReadonlySet<string> }): Check[] {
  const { counted, beside } = input.reports;
  const first = counted.map((p) => p.collectedAt).sort()[0] ?? "";
  const ours = beside.own_search.filter((p) => p.collectedAt <= first).length;
  return [
    fromNewSources(counted, input.newSources),
    share("own_search", "posts", ours, counted.length + beside.own_search.length),
    ...checksOfTheWeek(input),
  ];
}

const fromNewSources = (posts: readonly RadarPost[], fresh: ReadonlySet<string>): Check => {
  const all = outletsOf(posts).length;
  return share(
    "more_sources",
    "outlets",
    all - outletsOf(fromKnownOutlets(posts, fresh)).length,
    all,
  );
};

export interface ComparedInput extends CheckInput {
  /** Sources that gave no post in the weeks compared with. */
  newSources: ReadonlySet<string>;
  /** The system's posts among all that count, in the week and in each compared week. */
  now: Share;
  compared: Share[];
  /** Weeks a system of any age would be compared with. */
  weeks: number;
}

export function checksOfReported(input: ComparedInput): Check[] {
  const { counted } = input.reports;
  const { compared, weeks } = input;
  return [
    fromNewSources(counted, input.newSources),
    moreVolume(input.now, compared),
    // None in the count by construction; those left out of it are beside the row.
    share("own_search", "posts", 0, counted.length),
    share("new_in_catalogue", "weeks", weeks - compared.length, weeks),
    ...checksOfTheWeek(input),
  ];
}

/**
 * More reading explains a rise only when there is one and the system's share did not rise with it. The
 * weeks before are taken together: one of them alone may have been high by chance, and a share under
 * the highest of four says nothing.
 */
function moreVolume(now: Share, compared: readonly Share[]): VolumeCheck {
  if (!compared.length) return { id: "more_volume", value: "cannot_tell", why: "no_weeks" };
  const weeks = compared.length;
  const sum = (of: (w: Share) => number) => compared.reduce((n, w) => n + of(w), 0);
  const before = { posts: sum((w) => w.posts), of: sum((w) => w.of), weeks };
  const rose = now.posts * weeks > before.posts;
  const explains = rose && now.posts * before.of <= before.posts * now.of;
  return { id: "more_volume", value: explains ? "explains" : "not_seen", now, before };
}

/** A row with its checks, one of which may say that all its events are old ones. */
export function withChecks<T extends Reported>(row: T, checks: Check[]): T & { checks: Check[] } {
  const past = checks.some((c) => c.id === "look_back" && explained(c) === 1);
  return { ...row, ...(past ? { events: "past" as const } : {}), checks };
}
