import { postedAt } from "@/entities/dispatch/post-time";
import { hasIncidentWords } from "./incident-words";

/**
 * Which days have posts nobody has read for incidents. The main extraction was not asked for events
 * before its ninth prompt version, and the archive is not read again, so a day before that is empty
 * because it was not looked at, not because nothing happened. Pure.
 */

/** The first version of the main extraction that is asked what happened, where and when. */
export const FIRST_VERSION_WITH_EVENTS = 9;

export interface CoveragePost {
  publishedAt?: string;
  createdAt: string;
  /** Only of a post that neither the main extraction nor the incident reader was asked about. */
  unaskedText?: string;
}

/** A day is unread when more than this share of its posts are worded like an attack and unasked. */
const MAX_UNREAD_SHARE = 0.1;
/** A day with under this share of an ordinary day's posts was hardly collected. */
const MIN_POSTS_SHARE = 0.2;

/** An ordinary day is told from this many days back. */
const ORDINARY_DAYS = 90;
const addDays = (day: string, n: number) =>
  day ? new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10) : "";

/** Posts per day of publication, and those of them that nobody was asked about. */
export interface CoverageTally {
  all: ReadonlyMap<string, number>;
  unread: ReadonlyMap<string, number>;
}

export function tallyCoverage(posts: readonly CoveragePost[]): CoverageTally {
  const all = new Map<string, number>();
  const unread = new Map<string, number>();
  for (const p of posts) {
    const day = postedAt(p).slice(0, 10);
    all.set(day, (all.get(day) ?? 0) + 1);
    if (p.unaskedText && hasIncidentWords(p.unaskedText))
      unread.set(day, (unread.get(day) ?? 0) + 1);
  }
  return { all, unread };
}

export function unreadDays(days: readonly string[], { all, unread }: CoverageTally): string[] {
  // An old article is published long before it is collected: such days say nothing of an ordinary one.
  const since = addDays(days.at(-1) ?? "", -ORDINARY_DAYS);
  const counts = [...all].flatMap(([d, n]) => (d >= since ? [n] : [])).sort((a, b) => a - b);
  const ordinary = counts[Math.floor(counts.length / 2)] ?? 0;
  // The last two days are still coming in: few posts yet is no gap.
  const settled = days.slice(0, -2);
  return days.filter((d) => {
    const n = all.get(d) ?? 0;
    if (n < ordinary * MIN_POSTS_SHARE) return settled.includes(d);
    return (unread.get(d) ?? 0) > n * MAX_UNREAD_SHARE;
  });
}
