import type { ImageVerdict, MediaAsset } from "./types";

/**
 * Whether a picture from a post about this system is shown as one of its pictures, or set aside on
 * its page. A post is filed under every system it names, so its pictures are too: a post about
 * three systems and a president carries all four kinds of picture to each of them. The reader
 * already says what a picture is and which entry it resembles; this reads that answer per page.
 *
 * Set aside means listed apart, with the reason, never removed: the picture and every other page
 * it is on are untouched, and the analyst's thumb on this page takes it back.
 *
 * Who decides, in order:
 *  1. The analyst's thumb on this page (any entry of a merge group), newest first.
 *  2. The reader: a picture of people is not a picture of a system; a picture it says resembles
 *     another entry is set aside when something besides that reader backs it: the post is also
 *     filed under that entry (the extractor read the post's text, the reader only the picture), or
 *     a second reader of another provider named the same entry blind.
 *  3. Otherwise shown. A reader alone naming another entry is a say-so, not enough to move a
 *     picture, and a picture nobody has read is shown with no claim about it.
 * Pure.
 */

export type Placement =
  { setAside: false; by?: "analyst" } | { setAside: true; by: "analyst" | "reader"; why: string };

/** The analyst's newest thumb on any of these entries, or none. */
export function verdictFor(
  asset: MediaAsset | undefined,
  ids: ReadonlySet<string>,
): ImageVerdict | undefined {
  let found: ImageVerdict | undefined;
  for (const [id, v] of Object.entries(asset?.verdicts ?? {}))
    if (ids.has(id) && (!found || v.at > found.at)) found = v;
  return found;
}

/**
 * @param ids this entry and the entries merged into it
 * @param alsoFiledUnder the other entries the posts that carried the picture are filed under
 */
export function placementOf(
  asset: MediaAsset | undefined,
  ids: ReadonlySet<string>,
  alsoFiledUnder: ReadonlySet<string>,
): Placement {
  const thumb = verdictFor(asset, ids);
  if (thumb?.verdict === "not_this")
    return { setAside: true, by: "analyst", why: "An analyst marked this as not this system" };
  if (thumb?.verdict === "fits") return { setAside: false, by: "analyst" };

  const r = asset?.reading;
  if (!r || asset?.removed) return { setAside: false };
  const other = r.resembles && !r.resembles.withdrawn ? r.resembles : undefined;
  // A soldier holding the drone is read as people, but the reader still names the system.
  if (r.kind === "people" && !(other && ids.has(other.droneId)))
    return {
      setAside: true,
      by: "reader",
      why: "A model reads this as a picture of people, not of a system",
    };
  if (other && !ids.has(other.droneId)) {
    if (alsoFiledUnder.has(other.droneId))
      return {
        setAside: true,
        by: "reader",
        why: `A model says this shows ${other.name}, another system the post is about`,
      };
    if (other.reviewed?.agrees)
      return {
        setAside: true,
        by: "reader",
        why: `A model says this shows ${other.name}, and a second reader agrees`,
      };
  }
  return { setAside: false };
}
