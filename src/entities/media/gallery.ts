import { postedAt } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  isEvidence,
  NOT_A_SIGHTING,
  type DispatchMedia,
  type ImageKind,
  type ImageMark,
  type ImageResemblance,
  type ImageVerdict,
  type MediaAsset,
} from "./types";
import { joinKindChecks } from "./kind-check";
import { samePhoto } from "./phash";

/** The pictures of a post the app holds its own copy of. */
export const storedImages = (d: RawDispatch): DispatchMedia[] =>
  (d.media ?? []).filter((m) => !!m.asset);

/** Pictures the post carried that the app does not hold: shown as a note, never as a picture. */
export const unstoredCount = (d: RawDispatch): number =>
  (d.media ?? []).filter((m) => !m.asset).length;

/** A stored picture as a post would carry it, for one shown on its own. */
export const mediaOf = (a: MediaAsset): DispatchMedia => ({
  url: "",
  kind: "photo",
  asset: a.id,
  mime: a.mime,
  bytes: a.bytes,
  width: a.width,
  height: a.height,
  ...(a.phash ? { phash: a.phash } : {}),
});

/** What a page needs of a post to show its pictures: a post without its full text and analysis. */
export type PicturePost = Pick<
  RawDispatch,
  "id" | "sourceName" | "url" | "text" | "createdAt" | "publishedAt" | "droneIds" | "media"
>;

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
  /** The distinct stored files of the photo: other sizes, encodings and crops. Earliest first. */
  assets: string[];
}

/**
 * Kinds made from a template: two daily report cards differ in a few digits and match by content
 * like two crops of one photo, and so do two days' maps on one base map. Only the hash and the
 * bytes say such pictures are the same. Known only once a model has read the picture.
 */
const TEMPLATED: readonly ImageKind[] = [
  "infographic",
  "spec_card",
  "document",
  "screenshot",
  "map",
];

/** Whether the content comparison (media:copies) found these two to be one photograph. */
export function isCopy(
  a: string,
  b: string,
  assets: ReadonlyMap<string, MediaAsset> | undefined,
): boolean {
  const [x, y] = [assets?.get(a), assets?.get(b)];
  if (!x?.copies?.includes(b) && !y?.copies?.includes(a)) return false;
  return ![x, y].some((r) => r?.reading && TEMPLATED.includes(r.reading.kind));
}

/**
 * Every evidence image of the given posts, one group per photo: the same asset, a hash that
 * `samePhoto` calls the group's first photo (a flat hash never does), or, with the pictures'
 * records, another crop of that first photo.
 * A picture joins a group by matching its first member, not any member, so a run of pictures that
 * each differ a little from the last never chains two different photos into one. A duplicate stub
 * counts as a post that carried the photo.
 */
export function groupPhotos(
  dispatches: readonly PicturePost[],
  assets?: ReadonlyMap<string, MediaAsset>,
): PhotoGroup[] {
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
      (g) =>
        g.some((m) => m.asset === it.asset) ||
        samePhoto(g[0]!.phash, it.phash) ||
        isCopy(g[0]!.asset, it.asset, assets),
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
      assets: [...new Set(members.map((m) => m.asset))],
    };
  });
  return groups.sort((a, b) => b.firstSeen.at.localeCompare(a.firstSeen.at));
}

/**
 * What is known about a group's photo, on the record of the copy shown: that copy's own reading or,
 * when nobody has read it, another copy's; graphic when any copy was read so; and the newest thumb
 * per entry whichever copy it was given on, since which copy is shown changes as more arrive.
 */
export function groupRecord(
  g: Pick<PhotoGroup, "asset" | "assets">,
  assets: ReadonlyMap<string, MediaAsset>,
): MediaAsset | undefined {
  const shown = assets.get(g.asset);
  if (!shown || g.assets.length === 1) return shown;
  const all = g.assets.flatMap((id) => assets.get(id) ?? []);
  const reading = shown.reading ?? all.find((a) => a.reading)?.reading;
  const mark = all
    .flatMap((a) => a.mark ?? [])
    .reduce<ImageMark | undefined>((best, m) => (best && best.at >= m.at ? best : m), undefined);
  const kindCheck = joinKindChecks(all.flatMap((a) => a.kindCheck ?? []));
  const verdicts: Record<string, ImageVerdict> = {};
  for (const a of all)
    for (const [id, v] of Object.entries(a.verdicts ?? {}))
      if (!verdicts[id] || v.at > verdicts[id].at) verdicts[id] = v;
  return {
    ...shown,
    ...(reading ? { reading: { ...reading, graphic: all.some((a) => a.reading?.graphic) } } : {}),
    ...(Object.keys(verdicts).length ? { verdicts } : {}),
    ...(mark ? { mark } : {}),
    ...(kindCheck ? { kindCheck } : {}),
  };
}

/** The copy whose thumb for this entry is in force, else the first copy, where a new one is kept. */
export function thumbHolder(
  g: PhotoGroup,
  droneId: string,
  assets: ReadonlyMap<string, MediaAsset>,
): string {
  const at = (id: string) => assets.get(id)?.verdicts?.[droneId]?.at ?? "";
  return g.assets.reduce((best, id) => (at(id) > at(best) ? id : best), g.key);
}

/** Every copy that holds a thumb for this entry: taking the thumb back clears them all. */
export const thumbCopies = (
  g: PhotoGroup,
  droneId: string,
  assets: ReadonlyMap<string, MediaAsset>,
): string[] => g.assets.filter((id) => !!assets.get(id)?.verdicts?.[droneId]);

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
