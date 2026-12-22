import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  isEvidence,
  NOT_A_SIGHTING,
  type DispatchMedia,
  type ImageResemblance,
  type MediaAsset,
} from "./types";
import { samePhoto } from "./phash";

/** The pictures of a post the app holds its own copy of. */
export const storedImages = (d: RawDispatch): DispatchMedia[] =>
  (d.media ?? []).filter((m) => !!m.asset);

/** Pictures the post carried that the app does not hold: shown as a note, never as a picture. */
export const unstoredCount = (d: RawDispatch): number =>
  (d.media ?? []).filter((m) => !m.asset).length;

export interface PhotoPost {
  dispatchId: string;
  sourceName: string;
  /** When the post was published, UTC ISO whatever its feed wrote (`postedAt`). */
  at: string;
  url: string;
}

export interface PhotoGroup {
  /** Stable across renders: the asset of the first post that carried the photo. */
  key: string;
  /** The copy shown: the largest the posts carry, which need not be the first seen. */
  asset: string;
  phash?: string;
  /** The post that carried the copy shown. */
  shownIn: PhotoPost;
  /** The first post THIS system saw it in: not the first publication anywhere. */
  firstSeen: PhotoPost;
  posts: PhotoPost[];
  /** Distinct source names among the posts. */
  outlets: number;
  /** Distinct stored files of the photo (other sizes or encodings). */
  versions: number;
}

/**
 * Every evidence image of the given posts, one group per photo: the same asset, or a hash that
 * `samePhoto` calls the group's first photo (a flat hash never does, so it groups only by asset).
 * A picture joins a group by matching its first member, not any member, so a run of pictures that
 * each differ a little from the last never chains two different photos into one. A duplicate stub
 * counts as a post that carried the photo.
 */
export function groupPhotos(dispatches: readonly RawDispatch[]): PhotoGroup[] {
  type Item = { asset: string; phash?: string; area: number; post: PhotoPost };
  const items: Item[] = [];
  for (const d of dispatches)
    for (const m of d.media ?? [])
      if (isEvidence(m))
        items.push({
          asset: m.asset!,
          ...(m.phash ? { phash: m.phash } : {}),
          area: (m.width ?? 0) * (m.height ?? 0),
          post: { dispatchId: d.id, sourceName: d.sourceName, at: postedAt(d), url: d.url },
        });
  // Oldest first, so each group's first member, the one others are matched against, is the
  // earliest copy.
  items.sort((a, b) => a.post.at.localeCompare(b.post.at));

  const buckets: Item[][] = [];
  for (const it of items) {
    const home = buckets.find(
      (g) => g.some((m) => m.asset === it.asset) || samePhoto(g[0]!.phash, it.phash),
    );
    if (home) home.push(it);
    else buckets.push([it]);
  }

  const groups: PhotoGroup[] = buckets.map((members) => {
    const first = members[0]!;
    // The largest copy is shown; of equal sizes, the earliest.
    const shown = members.reduce((best, m) => (m.area > best.area ? m : best));
    // One entry per post: a post carrying the photo twice is still one post.
    const posts = [...new Map(members.map((m) => [m.post.dispatchId, m.post])).values()];
    return {
      key: first.asset,
      asset: shown.asset,
      ...(first.phash ? { phash: first.phash } : {}),
      shownIn: shown.post,
      firstSeen: first.post,
      posts,
      outlets: new Set(posts.map((p) => p.sourceName)).size,
      versions: new Set(members.map((m) => m.asset)).size,
    };
  });
  return groups.sort((a, b) => b.firstSeen.at.localeCompare(a.firstSeen.at));
}

/** A reading says the picture is not a photograph of a real object: a render, a card, a map. */
export const isNotASighting = (a: MediaAsset | undefined): boolean =>
  !!a?.reading && NOT_A_SIGHTING.includes(a.reading.kind);

/** What a model says this picture resembles among these entries, unless a second reader struck it. */
export function resemblanceTo(
  a: MediaAsset | undefined,
  ids: ReadonlySet<string>,
): ImageResemblance | undefined {
  const r = a?.reading?.resembles;
  return r && !r.withdrawn && !a?.removed && ids.has(r.droneId) ? r : undefined;
}

/**
 * The pictures a model says resemble this system that no post about it carries, so they are listed
 * on their own. Pictures the panel already shows are not repeated: they get the note inline.
 */
export function resemblanceOnly(
  found: readonly MediaAsset[],
  shown: ReadonlySet<string>,
  ids: ReadonlySet<string>,
): MediaAsset[] {
  return found.filter((a) => !shown.has(a.id) && !!resemblanceTo(a, ids));
}

/**
 * Whether a picture starts blurred. Stored war photographs include bodies, so the default is blurred;
 * a reading that says "not graphic" and names a kind that is no photograph of people (a render, a
 * card, a map) lifts it, and a reading that says "graphic" keeps it even when the analyst turned the
 * global blur off.
 */
export function startsBlurred(globalBlur: boolean, asset: MediaAsset | undefined): boolean {
  const r = asset?.reading;
  if (r?.graphic) return true;
  if (!globalBlur) return false;
  return !(r && !r.graphic && NOT_A_SIGHTING.includes(r.kind));
}

/** Plain words for what the reader says a picture is. */
export const KIND_LABEL: Record<string, string> = {
  system_photo: "photograph of a system",
  wreckage: "wreckage",
  component: "component",
  data_plate: "data plate or marking",
  launch_or_flight: "launch or flight",
  factory: "factory or storage",
  spec_card: "specification card",
  infographic: "infographic",
  render: "render or drawing",
  screenshot: "screenshot",
  map: "map",
  document: "document",
  people: "people",
  other: "other",
};

/** Plain words for why an image was not stored. */
export const MEDIA_ERROR_LABEL: Record<string, string> = {
  blocked: "link refused",
  gone: "link expired",
  too_large: "too large",
  not_image: "not an image",
  too_small: "too small",
  too_many_pixels: "too many pixels",
  timeout: "timed out",
  failed: "download failed",
  removed: "removed",
  budget: "storage budget reached",
};

/** Alt text: where the picture is from, and what a model took it for when one has read it. */
export function imageAlt(sourceName: string, asset: MediaAsset | undefined) {
  const r = asset?.reading;
  return `Image from ${sourceName}${r ? `, ${KIND_LABEL[r.kind] ?? r.kind}` : ""}`;
}

/** "2 images, not stored", with the reason when every one of them failed the same way. */
export function unstoredNote(missing: readonly DispatchMedia[]): string | null {
  if (missing.length === 0) return null;
  const reasons = new Set(missing.map((m) => m.error ?? ""));
  const only = reasons.size === 1 ? [...reasons][0] : "";
  const why = only ? (MEDIA_ERROR_LABEL[only] ?? only) : "";
  return `${missing.length} ${missing.length === 1 ? "image" : "images"}, not stored${why ? ` (${why})` : ""}`;
}
