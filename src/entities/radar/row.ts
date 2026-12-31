import type { Drone, ReportedEvent } from "@/entities/drone/types";
import type { SourceKind, SourcePlatform } from "@/entities/source/types";
import type { Beside } from "./read";
import type { RadarPost } from "./record";
import { dayOf, levelOf, outletsOf, type Level, type Reports, type VoiceContext } from "./reports";
import { DAY_MS } from "./weeks";

/** What every row of a list says about one system or one name in one week. Counts, never a verdict. */

/** Whose word it is: how many outlets of one kind that speak for one side. */
export interface Side {
  /** Both absent for an outlet nobody has classified; then the platform is all there is to say. */
  kind?: SourceKind;
  /** ISO2, or "independent". */
  alignment?: string;
  platform?: SourcePlatform;
  outlets: number;
}

export interface Reported {
  id: string;
  name: string;
  level: Level;
  /** The days of the first and the last counted post. */
  firstDay: string;
  lastDay: string;
  /** Outlets with a verbatim copy of a counted post and no counted post of their own. */
  carriedBy: number;
  /** Posts whose reading only matched the entry: not in the level. */
  matched: number;
  /** Posts filed on it that a level leaves out, by why. */
  beside: Record<Beside, number>;
  sides: Side[];
  /**
   * Whether the posts tell of events that differ in country or by two days. Otherwise they may all
   * tell one story: nothing here can detect that they do. "past": every post that dates an event
   * tells of one long before (the look-back check), however many those are.
   */
  events: "several" | "maybe_one" | "past";
}

function sidesOf(posts: readonly RadarPost[]): Side[] {
  const byOutlet = new Map(posts.map((p) => [p.outlet, p]));
  const sides = new Map<string, Side>();
  for (const p of byOutlet.values()) {
    const known = p.kind || p.alignment;
    const side = {
      ...(p.kind ? { kind: p.kind } : {}),
      ...(p.alignment ? { alignment: p.alignment } : {}),
      ...(!known && p.platform ? { platform: p.platform } : {}),
    };
    const key = JSON.stringify([side.kind, side.alignment, side.platform]);
    const held = sides.get(key);
    if (held) held.outlets++;
    else sides.set(key, { ...side, outlets: 1 });
  }
  return [...sides.values()].sort((a, b) => b.outlets - a.outlets);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Events that a post among `posts` states, with the posts that state them. */
export function eventsIn(
  events: readonly ReportedEvent[] | undefined,
  posts: readonly Pick<RadarPost, "postId">[],
): { event: ReportedEvent; posts: string[] }[] {
  const ids = new Set(posts.map((p) => p.postId));
  return (events ?? []).flatMap((event) => {
    const of = event.sources.flatMap((s) =>
      s.sourceId && ids.has(s.sourceId) ? [s.sourceId] : [],
    );
    return of.length ? [{ event, posts: [...new Set(of)] }] : [];
  });
}

/** The day an event is dated to; undefined when the report gives a month, a year or nothing. */
export const eventDay = (e: Pick<ReportedEvent, "date">): number | undefined =>
  e.date && DAY.test(e.date) ? Date.parse(e.date) : undefined;

function differ(a: ReportedEvent, b: ReportedEvent): boolean {
  if (a.country && b.country && a.country !== b.country) return true;
  const [x, y] = [eventDay(a), eventDay(b)];
  return x !== undefined && y !== undefined && Math.abs(x - y) >= 2 * DAY_MS;
}

/** Copies per post they copy, from every recorded post. */
export function copiesOf(posts: readonly RadarPost[]): Map<string, RadarPost[]> {
  const copies = new Map<string, RadarPost[]>();
  for (const p of posts)
    if (p.status === "duplicate" && p.duplicateOf)
      copies.set(p.duplicateOf, [...(copies.get(p.duplicateOf) ?? []), p]);
  return copies;
}

export interface RowContext extends VoiceContext {
  copies: ReadonlyMap<string, readonly RadarPost[]>;
}

/** `system` is absent for a name that has no entry. */
export function reportedIn(
  named: { id: string; name: string },
  reports: Reports,
  ctx: RowContext,
  system?: Pick<Drone, "reportedEvents">,
): Reported {
  const { counted, matched, beside } = reports;
  const days = counted.map(dayOf).sort();
  const own = new Set(outletsOf(counted));
  const copies = counted.flatMap((p) => ctx.copies.get(p.postId) ?? []);
  const events = eventsIn(system?.reportedEvents, counted).map((e) => e.event);
  return {
    ...named,
    level: levelOf(counted, ctx),
    firstDay: days[0] ?? "",
    lastDay: days.at(-1) ?? "",
    carriedBy: outletsOf(copies).filter((o) => !own.has(o)).length,
    matched: matched.length,
    beside: {
      own_search: beside.own_search.length,
      no_date: beside.no_date.length,
      not_live: beside.not_live.length,
    },
    sides: sidesOf(counted),
    events: events.some((a, i) => events.slice(i + 1).some((b) => differ(a, b)))
      ? "several"
      : "maybe_one",
  };
}
