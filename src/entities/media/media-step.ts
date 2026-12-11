import { MEDIA_LED_MAX_CHARS } from "@/entities/dispatch/post-text";
import { textExpired } from "@/entities/dispatch/relevance-sample";
import type { RawDispatch } from "@/entities/dispatch/types";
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

const timeOf = (d: RawDispatch) => Date.parse(d.publishedAt ?? d.createdAt);
const newestFirst = (a: RawDispatch, b: RawDispatch) => (timeOf(b) || 0) - (timeOf(a) || 0);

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
  return dispatches
    .filter((d) => {
      if (unfetchedIndices(d).length === 0) return false;
      if (phase === "before_analysis")
        return d.status === "pending" && d.mediaLed === true && (reading || relevant(d.text));
      const young = now - Date.parse(d.createdAt) <= AFTER_ANALYSIS_DAYS * DAY_MS;
      if (!young) return false;
      if (d.status === "processed") return true;
      return reading && d.status === "irrelevant" && d.mediaLed === true && !textExpired(d, now);
    })
    .sort(newestFirst);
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

const sameImage = (a: DispatchMedia, b: DispatchMedia) =>
  (!!a.asset && a.asset === b.asset) || samePhoto(a.phash, b.phash);

/**
 * The earlier post a media-led post only repeats: every evidence image it has is the same picture
 * as an evidence image of one earlier post, published within the shared-photo window, and its
 * caption says nothing that post does not. Null for a post with text of its own (a repost that
 * names the system is the report worth reading; the shared photo still makes the two one witness
 * through the claims' lineage), with no evidence image, or with one picture the other lacks.
 * `media` is the post's items with the canonical's asset set where they matched.
 */
export function photoDuplicateOf(
  post: RawDispatch,
  others: readonly RawDispatch[],
): { of: RawDispatch; media: DispatchMedia[] } | null {
  if (post.text.trim().length >= MEDIA_LED_MAX_CHARS) return null;
  const mine = evidenceOf(post);
  if (mine.length === 0) return null;
  const when = post.publishedAt ?? post.createdAt;
  const mineTime = timeOf(post);
  const earlier = others
    .filter(
      (o) =>
        o.id !== post.id &&
        o.status !== "duplicate" &&
        o.status !== "failed" &&
        withinPhotoWindow(o.publishedAt ?? o.createdAt, when) &&
        // A tie goes to the smaller id, so two posts never make each other the original.
        (timeOf(o) < mineTime || (timeOf(o) === mineTime && o.id < post.id)),
    )
    .sort((a, b) => timeOf(a) - timeOf(b) || (a.id < b.id ? -1 : 1));
  for (const o of earlier) {
    if (!addsNoText(post, o)) continue;
    const theirs = evidenceOf(o);
    const matches = mine.map((m) => theirs.find((t) => sameImage(m, t)));
    if (matches.some((t) => !t)) continue;
    const media = (post.media ?? []).map((m) => {
      const i = mine.indexOf(m);
      return i < 0 ? m : { ...m, asset: matches[i]!.asset! };
    });
    return { of: o, media };
  }
  return null;
}
