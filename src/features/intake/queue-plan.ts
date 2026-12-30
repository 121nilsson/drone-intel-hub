import {
  QUEUE_STANDINGS,
  STANDING_LABELS,
  type QueueStanding,
  type QueueStandingKind,
} from "@/entities/drone/queue-standing";
import type { Candidate, NameOf } from "@/entities/drone/types";
import { outletsText } from "@/shared/ui/event-labels";
import { RECENT_DAYS, ageInDays, ageText, type LikelySystem } from "./candidate-facts";

/**
 * What the Queue page leads with: the pending candidates grouped by what the system is waiting
 * for, soonest first. Pure, so the order and the dates the page prints can be tested. The rules
 * themselves live in `entities/drone/queue-standing.ts`; nothing here decides a candidate's fate.
 */

import { resolvesAt, type ResolvesAt } from "@/entities/drone/queue-resolutions";
export { resolvesAt, type ResolvesAt } from "@/entities/drone/queue-resolutions";
/** Sort key: the next sync first, then dates ascending, then what only an analyst resolves. */
export function resolvesSortKey(at: ResolvesAt): number {
  return at.kind === "sync" ? 0 : at.kind === "date" ? at.due : Number.POSITIVE_INFINITY;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The short form for a row: "next sync", "2027-01-10" or "analyst decides". */
export function resolvesAtShort(at: ResolvesAt): string {
  return at.kind === "sync" ? "next sync" : at.kind === "date" ? day(at.due) : "analyst decides";
}

export interface StandingGroup {
  standing: QueueStandingKind;
  label: string;
  /** The sentence of the member that resolves first (the dates in it are that member's). */
  resolves: string;
  count: number;
  /** Members that entered in the last RECENT_DAYS days: whether the group fills up or empties. */
  recent: number;
  /** When the first of them resolves, and how many fall due on that day (or at that sync). */
  next: ResolvesAt;
  nextCount: number;
  /** Members, the soonest first, then the most confident. */
  candidates: Candidate[];
}

/**
 * The pending candidates grouped by standing, ordered by how soon each group next resolves; ties
 * go to the larger group, then to the closed list's own order. A candidate without a standing
 * (the page has not computed one) is left out: it has nothing to be grouped by.
 */
export function groupByStanding(
  pending: readonly Candidate[],
  standings: ReadonlyMap<string, QueueStanding>,
  now: number,
): StandingGroup[] {
  const members = new Map<
    QueueStandingKind,
    { c: Candidate; s: QueueStanding; at: ResolvesAt; key: number }[]
  >();
  for (const c of pending) {
    const s = standings.get(c.id);
    if (!s) continue;
    const at = resolvesAt(s, now);
    const list = members.get(s.standing) ?? [];
    list.push({ c, s, at, key: resolvesSortKey(at) });
    members.set(s.standing, list);
  }
  const groups: StandingGroup[] = [];
  for (const [standing, list] of members) {
    list.sort(
      (a, b) =>
        a.key - b.key ||
        b.c.extraction.confidence - a.c.extraction.confidence ||
        a.c.id.localeCompare(b.c.id),
    );
    const first = list[0]!;
    // Same day for a date; the same sync for the rest.
    const sameWhen = (m: (typeof list)[number]) =>
      m.at.kind === "date" && first.at.kind === "date"
        ? day(m.at.due) === day(first.at.due)
        : m.at.kind === first.at.kind;
    groups.push({
      standing,
      label: STANDING_LABELS[standing],
      resolves: first.s.resolves,
      count: list.length,
      recent: list.filter((m) => ageInDays(m.c, now) < RECENT_DAYS).length,
      next: first.at,
      nextCount: list.filter(sameWhen).length,
      candidates: list.map((m) => m.c),
    });
  }
  const order = (k: QueueStandingKind) => QUEUE_STANDINGS.indexOf(k);
  return groups.sort((a, b) => {
    const ka = resolvesSortKey(a.next);
    const kb = resolvesSortKey(b.next);
    // Two infinities compare equal; `-` on them would be NaN.
    if (ka !== kb) return ka < kb ? -1 : 1;
    return b.count - a.count || order(a.standing) - order(b.standing);
  });
}

/**
 * One line of a group's header: "12 on 2027-01-10", "7 today", "3 on the next sync", "5 wait for
 * an analyst". Given `now`, a date that is today reads "today".
 */
export function nextLine(
  g: Pick<StandingGroup, "next" | "nextCount" | "count">,
  now?: number,
): string {
  if (g.next.kind === "sync") return `${g.nextCount} on the next sync`;
  if (g.next.kind === "date") {
    const due = day(g.next.due);
    return now !== undefined && due === day(now)
      ? `${g.nextCount} today`
      : `${g.nextCount} on ${due}`;
  }
  return `${g.count} wait for an analyst`;
}

export interface RowSummary {
  name: string;
  /** The outlet, or how many when several report the same. */
  reportedBy: string;
  age: string;
  /** When the standing is settled. */
  when: string;
}

/** What a collapsed row shows. */
export function rowSummary(
  c: Candidate,
  system: LikelySystem,
  outlets: number,
  standing: QueueStanding | undefined,
  now: number,
  nameOf: NameOf = (d) => d.name,
): RowSummary {
  return {
    name: system.entry ? nameOf(system.entry) : system.name,
    reportedBy: outlets > 1 ? outletsText(outlets) : c.source.split(" · ")[0] || c.source,
    age: ageText(ageInDays(c, now)),
    when: standing ? resolvesAtShort(resolvesAt(standing, now)) : "",
  };
}
