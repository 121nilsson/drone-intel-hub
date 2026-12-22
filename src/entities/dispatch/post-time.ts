import type { RawDispatch } from "./types";

/**
 * When a post was published, as one comparable time. A stored `publishedAt` keeps the feed's own
 * wording: an RSS post says "Tue, 22 Dec 2026 08:26:27 +0000" where a Telegram post says
 * "2026-12-22T11:55:54+00:00". Compared as text the first sorts by its weekday and above every ISO
 * time, and its first ten characters are no day. So order, label and cut a post's date through
 * here, never through the raw string.
 */

type Dated = Pick<RawDispatch, "publishedAt" | "createdAt">;

/** A time with nothing after the clock, or a written-out day alone: no zone is stated. */
const ZONELESS = /[T ]\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?(?: ?[AP]M)?$|^[^:]* \d{4}$/i;

/**
 * Epoch ms of a stored time in either format; undefined when it is missing or unreadable, and for
 * the 1970 a feed writes when it has no date. One without a zone is read as UTC: as local time it
 * would differ between the server and the browser.
 */
export function readTime(at: string | null | undefined): number | undefined {
  const s = at?.trim() ?? "";
  const zone = !ZONELESS.test(s) ? "" : /^\d{4}-\d\d-\d\dT/.test(s) ? "Z" : " UTC";
  const t = Date.parse(s + zone);
  return t > 0 ? t : undefined;
}

/**
 * Epoch ms a post is placed at: its publication, else when it was collected. Not when it was
 * processed, which every re-reading moves. A post with neither is the oldest there is.
 */
export const postTime = (d: Dated): number => readTime(d.publishedAt) ?? readTime(d.createdAt) ?? 0;

/** The same moment as a UTC ISO string, safe to compare as text and to cut to a day; "" for none. */
export function postedAt(d: Dated): string {
  const t = postTime(d);
  return t ? new Date(t).toISOString() : "";
}

/** A sorted copy, newest first; posts of the same moment keep their order. Reads each date once. */
export const newestFirst = <T extends Dated>(posts: readonly T[]): T[] =>
  posts
    .map((post) => ({ post, at: postTime(post) }))
    .sort((a, b) => b.at - a.at)
    .map((x) => x.post);
