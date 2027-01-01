import type { RawDispatch } from "@/entities/dispatch/types";
import { mentionsName } from "@/entities/drone/name-key";
import { setAsideAsJunk } from "./junk-filter";
import { otherKindOn } from "./kind-check";
import { screenedOut } from "./people-filter";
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
 *     Then the mark on the picture itself: a system, or people or not relevant (both hidden), whatever a model says.
 *  2. The reader: a picture of people is not a picture of a system; a picture it says resembles
 *     another entry is set aside when something besides that reader backs it: the post is also
 *     filed under that entry (the extractor read the post's text, the reader only the picture), or
 *     a second reader of another provider named the same entry blind.
 *     Until a reader has looked, the people filter (people-filter.ts) stands in for the first half.
 *     Then the junk filter (junk-filter.ts), where no reader saw a system: it has learned from what
 *     analysts hide.
 *  3. The kind check (kind-check.ts), where no reader names this entry: a tank is not a picture of a
 *     drone. It says what a picture is not, never which system it shows.
 *  4. The post: a picture needs a reason to be here. It is shown when the reader names this entry,
 *     when a post that carried it is about this entry alone, or when that post's headline names it.
 *     Otherwise the post only mentions the system, and its pictures are listed as that (`by`
 *     "post"). Measured 2026-12-25: 1,234 of 2,589 pictures not set aside by 1 or 2 had no such
 *     reason, and about 5 of 30 looked at showed the system of the page; pictures on three or more
 *     pages went from 267 to 13.
 * A reader alone naming another entry is a say-so: it neither moves a picture nor keeps it.
 * Pure.
 */

export type Placement =
  | { setAside: false; by?: "analyst" }
  | { setAside: true; by: "analyst" | "reader" | "filter" | "post"; why: string };

/** What the posts that carried a picture say about whose picture it is. */
export interface Filing {
  /** The other entries those posts are filed under. */
  others: ReadonlySet<string>;
  /** One of them is filed under this entry alone. */
  only: boolean;
  /** One of them names this entry in its headline. */
  headline: boolean;
}

/** A headline is the first line; a feed that writes title and text on one line is cut here. */
const HEADLINE_CHARS = 200;
const headlineOf = (text: string) =>
  (text.trimStart().split("\n", 1)[0] ?? "").slice(0, HEADLINE_CHARS);

/**
 * @param ids this entry and the entries merged into it
 * @param names every name those entries go by
 * @param inCatalogue false for an entry that is retired or gone: a post that also named one of
 *   those is not about another system
 */
export function filingOf(
  posts: readonly Pick<RawDispatch, "droneIds" | "text">[],
  ids: ReadonlySet<string>,
  names: readonly string[],
  inCatalogue: (id: string) => boolean = () => true,
): Filing {
  const others = new Set<string>();
  let only = false;
  let headline = false;
  for (const p of posts) {
    const rest = (p.droneIds ?? []).filter((id) => !ids.has(id) && inCatalogue(id));
    for (const id of rest) others.add(id);
    only ||= rest.length === 0;
    if (!headline) {
      const line = headlineOf(p.text ?? "");
      headline = names.some((n) => mentionsName(line, n));
    }
  }
  return { others, only, headline };
}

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
 * @param filing what the posts that carried it say; absent for a picture no post here carried
 */
export function placementOf(
  asset: MediaAsset | undefined,
  ids: ReadonlySet<string>,
  filing?: Filing,
): Placement {
  const thumb = verdictFor(asset, ids);
  if (thumb?.verdict === "not_this")
    return { setAside: true, by: "analyst", why: "An analyst marked this as not this system" };
  if (thumb?.verdict === "fits") return { setAside: false, by: "analyst" };
  if (asset?.mark && asset.mark.value !== "system")
    return { setAside: true, by: "analyst", why: "An analyst hid this picture on every page" };

  const r = asset?.reading;
  const other = r?.resembles && !r.resembles.withdrawn ? r.resembles : undefined;
  // A soldier holding the drone is read as people, but the reader still names the system.
  const markedSystem = asset?.mark?.value === "system";
  if (r?.kind === "people" && !markedSystem && !(other && ids.has(other.droneId)))
    return {
      setAside: true,
      by: "reader",
      why: "A model reads this as a picture of people, not of a system",
    };
  if (screenedOut(asset))
    return {
      setAside: true,
      by: "filter",
      why: "The people filter takes this for a picture of people; no reader has looked at it yet",
    };
  if (setAsideAsJunk(asset))
    return {
      setAside: true,
      by: "filter",
      why: "The junk filter takes this for a picture like those analysts hide; mark it as a system to keep it",
    };
  if (other && !ids.has(other.droneId)) {
    if (filing?.others.has(other.droneId))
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
  if (other && ids.has(other.droneId)) return { setAside: false };
  const kind = markedSystem ? undefined : otherKindOn(asset, ids);
  if (kind) return { setAside: true, by: "filter", why: kind };
  if (!filing || filing.only || filing.headline) return { setAside: false };
  return {
    setAside: true,
    by: "post",
    why: "The post mentions this system among others; nothing says the picture shows it",
  };
}
