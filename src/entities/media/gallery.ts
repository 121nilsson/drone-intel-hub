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
  at: string;
  url: string;
}

export interface PhotoGroup {
  key: string;
  asset: string;
  phash?: string;
  /** The first post THIS system saw it in: not the first publication anywhere. */
  firstSeen: PhotoPost;
  posts: PhotoPost[];
  /** Distinct source names among the posts. */
  outlets: number;
}

const postTime = (d: RawDispatch) => d.publishedAt ?? d.createdAt;

/**
 * Every evidence image of the given posts, one group per photo: the same asset, or hashes that
 * `samePhoto` calls one photo (a flat hash never does, so it groups only by asset). A duplicate
 * stub counts as a post that carried the photo.
 */
export function groupPhotos(dispatches: readonly RawDispatch[]): PhotoGroup[] {
  type Item = { asset: string; phash?: string; post: PhotoPost };
  const items: Item[] = [];
  for (const d of dispatches)
    for (const m of d.media ?? [])
      if (isEvidence(m))
        items.push({
          asset: m.asset!,
          ...(m.phash ? { phash: m.phash } : {}),
          post: { dispatchId: d.id, sourceName: d.sourceName, at: postTime(d), url: d.url },
        });

  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const [x, y] = [find(a), find(b)];
    if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
  };
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      if (items[i]!.asset === items[j]!.asset || samePhoto(items[i]!.phash, items[j]!.phash))
        union(i, j);

  const buckets = new Map<number, Item[]>();
  items.forEach((it, i) => {
    const r = find(i);
    buckets.set(r, [...(buckets.get(r) ?? []), it]);
  });

  const groups: PhotoGroup[] = [];
  for (const members of buckets.values()) {
    const sorted = [...members].sort((a, b) => a.post.at.localeCompare(b.post.at));
    const first = sorted[0]!;
    // One entry per post: a post carrying the photo twice is still one post.
    const posts = [...new Map(sorted.map((m) => [m.post.dispatchId, m.post])).values()];
    groups.push({
      key: first.asset,
      asset: first.asset,
      ...(first.phash ? { phash: first.phash } : {}),
      firstSeen: first.post,
      posts,
      outlets: new Set(posts.map((p) => p.sourceName)).size,
    });
  }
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
