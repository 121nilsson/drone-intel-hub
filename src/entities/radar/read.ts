import { canonicalId } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import type { DateBasis, RadarMention, RadarPost } from "./record";

/** How recorded rows are read: which posts a level counts, and which systems they name today. */

/** A post collected longer than this from its publication was not followed live. */
const LIVE_MS = 48 * 3_600_000;

const PUBLICATION: ReadonlySet<DateBasis> = new Set(["published", "declared", "unstamped"]);

/**
 * Why a post is counted beside a level and not in it: our own search fetched it, nothing says when
 * it was published, or it was collected more than 48 hours from then.
 */
export type Beside = "own_search" | "no_date" | "not_live";

type Placed = Pick<RadarPost, "ownSearch" | "dateBasis" | "publishedAt" | "collectedAt">;

/** Undefined for a post that counts in a level. */
export function besideLevel(post: Placed): Beside | undefined {
  if (post.ownSearch) return "own_search";
  if (!PUBLICATION.has(post.dateBasis) || !post.publishedAt) return "no_date";
  // A clock that runs ahead dates a post minutes after it was collected; a date days ahead is wrong.
  const apart = Math.abs(Date.parse(post.collectedAt) - Date.parse(post.publishedAt));
  return apart <= LIVE_MS ? undefined : "not_live";
}

/** The posts a level counts, and the rest by reason, so that none is left out without a word. */
export function splitByLevel<T extends Placed>(
  posts: readonly T[],
): { counted: T[]; beside: Record<Beside, T[]> } {
  const counted: T[] = [];
  const beside: Record<Beside, T[]> = { own_search: [], no_date: [], not_live: [] };
  for (const post of posts) {
    const why = besideLevel(post);
    (why ? beside[why] : counted).push(post);
  }
  return { counted, beside };
}

export interface SubjectToday {
  /** The entry that answers to the recorded id today; the recorded id when no entry has it. */
  id: string;
  /** Some mention of it was filed when it was written. */
  filed: boolean;
  /** Every mention of it came later than the post's own row. */
  late: boolean;
}

/**
 * Each post's systems as the catalogue has them today: ids are stored as they were filed, and a
 * post that names two entries since merged names one system. `stored` is the stored catalogue, not
 * the view, which has no merged-away entries.
 */
export function subjectsToday(
  mentions: readonly Pick<RadarMention, "postId" | "subject" | "filed" | "late">[],
  stored: readonly Drone[],
): Map<string, SubjectToday[]> {
  const byId = new Map(stored.map((d) => [d.id, d]));
  const byPost = new Map<string, Map<string, SubjectToday>>();
  for (const m of mentions) {
    const id = canonicalId(m.subject, byId);
    const subjects = byPost.get(m.postId) ?? new Map<string, SubjectToday>();
    const held = subjects.get(id);
    subjects.set(id, {
      id,
      filed: m.filed || !!held?.filed,
      late: m.late && (held?.late ?? true),
    });
    byPost.set(m.postId, subjects);
  }
  return new Map([...byPost].map(([post, subjects]) => [post, [...subjects.values()]]));
}
