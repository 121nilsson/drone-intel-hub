import { postTime } from "@/entities/dispatch/post-time";
import { distinctOutlets } from "@/features/briefing/outlets";
import type { Span } from "@/features/briefing/week-figures";

/** What a post needs to be counted; a stored post and the server's lean row both have it. */
export interface TalliedPost {
  sourceName: string;
  droneIds?: readonly string[];
  publishedAt?: string | undefined;
  createdAt: string;
}

export interface WeekTally {
  /** Analysed posts published in the span. */
  posts: number;
  outlets: number;
  /** Those of them that name a catalogued system. */
  linked: number;
  systems: ReadonlyMap<string, { posts: number; outlets: string[] }>;
}

/**
 * One week's analysed posts counted by system. This week's are at hand and last week's come from
 * the server, so both go through here: a difference between them is then a difference in the
 * reporting. `resolve` gives the entry an id stands for today, since a post keeps the id it was
 * filed under when the entry is merged into another.
 */
export function tallyWeek(
  posts: Iterable<TalliedPost>,
  { from, to }: Span,
  resolve: (id: string) => string | undefined,
): WeekTally {
  const sources: string[] = [];
  const systems = new Map<string, string[]>();
  let linked = 0;
  for (const post of posts) {
    const at = postTime(post);
    if (at < from || at >= to) continue;
    sources.push(post.sourceName);
    const ids = new Set((post.droneIds ?? []).flatMap((id) => resolve(id) ?? []));
    if (ids.size) linked++;
    for (const id of ids) systems.set(id, [...(systems.get(id) ?? []), post.sourceName]);
  }
  return {
    posts: sources.length,
    outlets: distinctOutlets(sources).length,
    linked,
    systems: new Map(
      [...systems].map(([id, s]) => [id, { posts: s.length, outlets: distinctOutlets(s) }]),
    ),
  };
}
