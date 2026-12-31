import type { Drone } from "@/entities/drone/types";
import type { RadarPost } from "./record";
import { outletsOf, type Level, type Reports } from "./reports";
import { eventDay, eventsIn } from "./row";
import { DAY_MS } from "./weeks";

/**
 * What else could explain a row. Three values and never "ruled out": "explains" for a part of the
 * row (n of m), "not_seen" in what was looked at (m), and "cannot_tell", which is also what a check
 * says when the field it needs is missing.
 */

export type CheckId =
  /** Sources that had given nothing in the weeks compared with. */
  | "more_sources"
  /** More was read that week (n) than in any week before (m), and the system's share did not rise. */
  | "more_volume"
  /** Outlets that carry a text another of them had. */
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

export type Check = { id: CheckId } & (
  | { value: "explains"; n: number; m: number; unit: CheckUnit }
  | { value: "not_seen"; m: number; unit: CheckUnit }
  | { value: "cannot_tell"; why: CannotTell; n?: number; m?: number }
);

/** A post that names this many systems is a round-up. */
export const ROUNDUP_SYSTEMS = 5;
/** An event dated this long before its post was collected is one looked back on. */
const LOOK_BACK_MS = 28 * DAY_MS;

const share = (id: CheckId, unit: CheckUnit, n: number, m: number): Check =>
  n > 0 ? { id, value: "explains", n, m, unit } : { id, value: "not_seen", m, unit };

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
  const outlets = outletsOf(posts);
  // An outlet with a feed we have read for long is not new to us, whatever its other feeds are.
  const old = new Set(outletsOf(posts.filter((p) => !fresh.has(p.sourceId))));
  return share(
    "more_sources",
    "outlets",
    outlets.filter((o) => !old.has(o)).length,
    outlets.length,
  );
};

export interface ComparedInput extends CheckInput {
  /** Sources that gave no post in the weeks compared with. */
  newSources: ReadonlySet<string>;
  /** Analysed posts followed live in the week, and in each compared week with the system's posts. */
  stream: number;
  compared: { stream: number; posts: number }[];
  /** Weeks a system of any age would be compared with. */
  weeks: number;
}

export function checksOfReported(input: ComparedInput): Check[] {
  const { counted } = input.reports;
  const { compared, stream, weeks } = input;
  return [
    fromNewSources(counted, input.newSources),
    moreVolume(counted.length, stream, compared),
    // None in the count by construction; those left out of it are beside the row.
    share("own_search", "posts", 0, counted.length),
    share("new_in_catalogue", "weeks", weeks - compared.length, weeks),
    ...checksOfTheWeek(input),
  ];
}

function moreVolume(
  posts: number,
  stream: number,
  compared: readonly { stream: number; posts: number }[],
): Check {
  if (!compared.length) return { id: "more_volume", value: "cannot_tell", why: "no_weeks" };
  const most = Math.max(...compared.map((w) => w.stream));
  const highest = Math.max(...compared.map((w) => (w.stream ? w.posts / w.stream : 0)));
  return stream > most && posts / stream <= highest
    ? { id: "more_volume", value: "explains", n: stream, m: most, unit: "posts" }
    : { id: "more_volume", value: "not_seen", m: compared.length, unit: "weeks" };
}
