import { groupVoices } from "@/entities/drone/verification-sources";
import type { Drone } from "@/entities/drone/types";
import { besideLevel, subjectsToday, type Beside } from "./read";
import type { RadarMention, RadarPost } from "./record";
import { COMPARED_WEEKS } from "./strip";
import { WEEK_MS, weekOf, weeksEnd } from "./weeks";

/**
 * Who reported what in which week, from the recorded rows. A level counts posts that were followed
 * live (read.ts) and are filed on the entry; what is left out is kept beside it by its reason.
 */

/** What the archive knows about a post beside its recorded row. Read anew each night. */
export interface PostFacts {
  contentHash?: string;
  /** Outlet keys it takes its content from, and the hashes of its pictures (`Voice`). */
  origins?: string[];
  photos?: string[];
  /** The pipeline version that last read it. */
  reader?: string;
  /** Its reading is a fallback: a model was owed and did not answer. */
  degraded?: boolean;
}

/** One system's posts in one week. */
export interface Reports {
  /** Followed live and filed on the entry: the level. */
  counted: RadarPost[];
  /** Followed live, but a reading only matched the entry and nothing was filed. */
  matched: RadarPost[];
  /** Filed on the entry and not followed live, or fetched by our own search. */
  beside: Record<Beside, RadarPost[]>;
}

/** The nightly scan does not start on the same second each night. */
const SCAN_DRIFT_MS = 3_600_000;

export interface WeekReports {
  of(id: string, week: number): Reports;
  /** The systems a level of the week counts. */
  systems(week: number): string[];
  /** Analysed posts followed live, whatever they name: how much was read that week. */
  stream(week: number): number;
  /**
   * The outlets new to a week's counts, by their keys: with a post in that stream and none in the four
   * weeks before. Most were not read before then. Others were, on another feed or not, but gave only
   * posts that cannot count, such as web pages without a date: their first dated post raises a level
   * just as a new outlet's does. Judged over all its feeds, so a new feed of an outlet that counted
   * before is not new.
   */
  newOutlets(week: number): ReadonlySet<string>;
  /** The outlets with a post in that stream. */
  outlets(week: number): ReadonlySet<string>;
  /** How many systems a post names today, filed or matched. */
  named(postId: string): number;
}

const none = (): Reports => ({
  counted: [],
  matched: [],
  beside: { own_search: [], no_date: [], not_live: [] },
});

export function weekReports(
  recorded: { posts: readonly RadarPost[]; mentions: readonly RadarMention[] },
  stored: readonly Drone[],
  now: number,
): WeekReports {
  const end = weeksEnd(now);
  const postById = new Map(recorded.posts.map((p) => [p.postId, p]));
  /**
   * An older week is read as it was known when it was as old as the newest one is now. Some posts
   * wait to be read, and the Queue files some days later: without this every earlier week would have
   * had longer for both.
   */
  const inTime = (post: RadarPost, known: string): boolean => {
    const week = Math.max(0, weekOf(Date.parse(post.collectedAt), end));
    return Date.parse(known) <= now - week * WEEK_MS + SCAN_DRIFT_MS;
  };
  // A backfilled post does not say when it was first read, so it counts; a late mention of one does.
  const readInTime = (post: RadarPost) =>
    post.backfilled || inTime(post, post.judgedAt ?? post.collectedAt);
  const subjects = subjectsToday(
    recorded.mentions.filter((m) => {
      const post = postById.get(m.postId);
      return !!post && (!m.late || inTime(post, m.writtenAt));
    }),
    stored,
  );

  const weeks = new Map<number, Map<string, Reports>>();
  const streams = new Map<number, RadarPost[]>();
  for (const post of recorded.posts) {
    if (post.status !== "processed" || !readInTime(post)) continue;
    const week = weekOf(Date.parse(post.collectedAt), end);
    const why = besideLevel(post);
    if (!why) {
      const stream = streams.get(week);
      if (stream) stream.push(post);
      else streams.set(week, [post]);
    }
    const systems = weeks.get(week) ?? new Map<string, Reports>();
    weeks.set(week, systems);
    for (const s of subjects.get(post.postId) ?? []) {
      if (why && !s.filed) continue;
      const reports = systems.get(s.id) ?? none();
      systems.set(s.id, reports);
      (why ? reports.beside[why] : s.filed ? reports.counted : reports.matched).push(post);
    }
  }
  return {
    of: (id, week) => weeks.get(week)?.get(id) ?? none(),
    systems: (week) =>
      [...(weeks.get(week) ?? [])].filter(([, r]) => r.counted.length > 0).map(([id]) => id),
    stream: (week) => streams.get(week)?.length ?? 0,
    outlets: (week) => new Set(outletsOf(streams.get(week) ?? [])),
    newOutlets: (week) => {
      const heard = new Set(
        Array.from({ length: COMPARED_WEEKS }, (_, i) =>
          outletsOf(streams.get(week + i + 1) ?? []),
        ).flat(),
      );
      return new Set(outletsOf(streams.get(week) ?? []).filter((o) => !heard.has(o)));
    },
    named: (postId) => subjects.get(postId)?.length ?? 0,
  };
}

/** What tells two outlets from one: each post's facts, and the outlets that carry each other's text. */
export interface VoiceContext {
  facts: ReadonlyMap<string, PostFacts>;
  /** Outlet key to echo network (entities/source/echo-network.ts); absent when it was not read. */
  networks?: ReadonlyMap<string, string> | undefined;
}

export const dayOf = (post: Pick<RadarPost, "collectedAt">): string =>
  post.collectedAt.slice(0, 10);

/**
 * The outlets that count as separate sources, by their keys. Outlets are grouped per day with
 * `groupVoices` and never over the week, which would chain them together through one shared text. A
 * day's group adds a source only when none of its outlets has been counted on an earlier day.
 */
export function separateSources(
  posts: readonly RadarPost[],
  { facts, networks }: VoiceContext,
): string[] {
  const days = new Map<string, RadarPost[]>();
  for (const p of posts) days.set(dayOf(p), [...(days.get(dayOf(p)) ?? []), p]);
  const counted = new Set<string>();
  for (const [, of] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    const voices = of.map((p) => {
      const f = facts.get(p.postId);
      return {
        outlet: p.outlet,
        contentHash: f?.contentHash,
        origins: f?.origins,
        photos: f?.photos,
        publishedAt: p.publishedAt,
      };
    });
    for (const group of groupVoices(voices, { networks })) {
      const outlets = group.map((i) => of[i]!.outlet);
      if (!outlets.some((o) => counted.has(o))) counted.add(outlets[0]!);
    }
  }
  return [...counted];
}

export const outletsOf = (posts: readonly RadarPost[]): string[] => [
  ...new Set(posts.map((p) => p.outlet)),
];

/** How often something was reported in a week. */
export interface Level {
  /** Separate sources (`separateSources`). */
  sources: number;
  outlets: number;
  days: number;
  posts: number;
}

export const levelOf = (posts: readonly RadarPost[], voices: VoiceContext): Level => ({
  sources: separateSources(posts, voices).length,
  outlets: outletsOf(posts).length,
  days: new Set(posts.map(dayOf)).size,
  posts: posts.length,
});
