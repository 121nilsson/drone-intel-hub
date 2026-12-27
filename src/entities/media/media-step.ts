import { newestFirst, postTime, postedAt } from "@/entities/dispatch/post-time";
import { MEDIA_LED_MAX_CHARS } from "@/entities/dispatch/post-text";
import { textExpired } from "@/entities/dispatch/relevance-sample";
import type { RawDispatch } from "@/entities/dispatch/types";
import { pairKey } from "./copy-work";
import { samePhoto, withinPhotoWindow } from "./phash";
import {
  isEvidence,
  MAX_MEDIA_ATTEMPTS,
  MAX_MEDIA_PER_POST,
  type DispatchMedia,
  type MediaFetchError,
} from "./types";

/**
 * Which posts the fetch step works on, and when a media-led post is a repost of a photo already
 * stored. Pure: the step in shared/infra/media/store-media.server.ts does the fetching and writing.
 */

/** An error that retrying will not change. "timeout", "failed" and "budget" are tried again. */
export const FINAL_MEDIA_ERRORS: readonly MediaFetchError[] = [
  "blocked",
  "gone",
  "too_large",
  "not_image",
  "too_small",
  "too_many_pixels",
  "removed",
];

const DAY_MS = 86_400_000;
/** A processed post's images are fetched only while the post is this young: a link older than that has usually expired. */
export const AFTER_ANALYSIS_DAYS = 3;

export type MediaPhase = "before_analysis" | "after_analysis";

/** No asset yet, and neither a final error nor the attempt limit. */
export function isUnfetched(m: DispatchMedia): boolean {
  if (m.asset) return false;
  if ((m.attempts ?? 0) >= MAX_MEDIA_ATTEMPTS) return false;
  return !(m.error && FINAL_MEDIA_ERRORS.includes(m.error));
}

/** Positions of the items to fetch: link previews last, at most MAX_MEDIA_PER_POST. */
export function unfetchedIndices(d: Pick<RawDispatch, "media">): number[] {
  const all = (d.media ?? []).map((m, i) => ({ m, i })).filter((x) => isUnfetched(x.m));
  const own = all.filter((x) => x.m.kind !== "link_preview");
  const previews = all.filter((x) => x.m.kind === "link_preview");
  return [...own, ...previews].slice(0, MAX_MEDIA_PER_POST).map((x) => x.i);
}

export interface MediaWorkOptions {
  /**
   * An image reading is on, so a picture can rescue a post the text gate would drop. Off until the
   * image-reading wave turns it on.
   */
  readingEnabled?: boolean;
}

/** The posts with something to fetch in this phase, newest first. */
export function mediaWork(
  dispatches: readonly RawDispatch[],
  phase: MediaPhase,
  now: number,
  relevant: (text: string) => boolean = () => true,
  opts: MediaWorkOptions = {},
): RawDispatch[] {
  const reading = opts.readingEnabled === true;
  return newestFirst(
    dispatches.filter((d) => {
      if (unfetchedIndices(d).length === 0) return false;
      if (phase === "before_analysis")
        return d.status === "pending" && d.mediaLed === true && (reading || relevant(d.text));
      const young = now - Date.parse(d.createdAt) <= AFTER_ANALYSIS_DAYS * DAY_MS;
      if (!young) return false;
      if (d.status === "processed") return true;
      return reading && d.status === "irrelevant" && d.mediaLed === true && !textExpired(d, now);
    }),
  );
}

const evidenceOf = (d: Pick<RawDispatch, "media">) => (d.media ?? []).filter(isEvidence);

/** A caption reduced to what it says: no links, case, punctuation or spacing. */
const said = (text: string) =>
  text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The repost says nothing the earlier post does not: no caption, or one the earlier text contains. */
const addsNoText = (post: RawDispatch, earlier: RawDispatch) => {
  const mine = said(post.text);
  return mine === "" || said(earlier.text).includes(mine);
};

/** The earlier posts a media-led post may only repeat, by time and text, the first one first. */
function mayRepeat(post: RawDispatch, others: readonly RawDispatch[]): RawDispatch[] {
  if (post.text.trim().length >= MEDIA_LED_MAX_CHARS) return [];
  const when = postedAt(post);
  const mineTime = postTime(post);
  return others
    .filter(
      (o) =>
        o.id !== post.id &&
        o.status !== "duplicate" &&
        o.status !== "failed" &&
        withinPhotoWindow(postedAt(o), when) &&
        // A tie goes to the smaller id, so two posts never make each other the original.
        (postTime(o) < mineTime || (postTime(o) === mineTime && o.id < post.id)) &&
        addsNoText(post, o),
    )
    .sort((a, b) => postTime(a) - postTime(b) || (a.id < b.id ? -1 : 1));
}

/**
 * The pairs of stored files the hash takes for one picture and the pixels have to confirm before
 * `photoDuplicateOf` folds the post: a fold deletes the post's own file, and near hashes also belong
 * to two frames of one film and to today's card and yesterday's. Only of earlier posts that would
 * hold every picture of this one.
 */
export function repostsToCompare(
  post: RawDispatch,
  others: readonly RawDispatch[],
): [string, string][] {
  const mine = evidenceOf(post);
  if (mine.length === 0) return [];
  const pairs = new Map<string, [string, string]>();
  for (const o of mayRepeat(post, others)) {
    const theirs = evidenceOf(o);
    const near = mine.map((m) =>
      theirs.filter((t) => t.asset === m.asset || samePhoto(m.phash, t.phash)),
    );
    if (near.some((ts) => ts.length === 0)) continue;
    near.forEach((ts, i) => {
      const own = mine[i]!.asset!;
      if (ts.some((t) => t.asset === own)) return;
      for (const t of ts) pairs.set(pairKey(own, t.asset!), [own, t.asset!]);
    });
  }
  return [...pairs.values()];
}

/**
 * The earlier post a media-led post only repeats: every evidence image it has is the same picture
 * as an evidence image of one earlier post, published within the shared-photo window, and its
 * caption says nothing that post does not. Null for a post with text of its own (a repost that
 * names the system is the report worth reading; the shared photo still makes the two one witness
 * through the claims' lineage), with no evidence image, or with one picture the other lacks.
 * `media` is the post's items with the canonical's asset set where they matched. `confirmed` holds the
 * pairs of `repostsToCompare` whose pixels agree, by `pairKey`; other files are the same picture only
 * when they are the same bytes.
 */
export function photoDuplicateOf(
  post: RawDispatch,
  others: readonly RawDispatch[],
  confirmed: ReadonlySet<string>,
): { of: RawDispatch; media: DispatchMedia[] } | null {
  const mine = evidenceOf(post);
  if (mine.length === 0) return null;
  for (const o of mayRepeat(post, others)) {
    const theirs = evidenceOf(o);
    // Its own bytes first: a file that needs no swap keeps its place.
    const matches = mine.map(
      (m) =>
        theirs.find((t) => t.asset === m.asset) ??
        theirs.find((t) => confirmed.has(pairKey(m.asset!, t.asset!))),
    );
    if (matches.some((t) => !t)) continue;
    const media = (post.media ?? []).map((m) => {
      const i = mine.indexOf(m);
      return i < 0 ? m : { ...m, asset: matches[i]!.asset! };
    });
    return { of: o, media };
  }
  return null;
}
