import type { ImageText, RawDispatch } from "@/entities/dispatch/types";
import { isFlatHash, samePhoto } from "./phash";
import { isEvidence, type DispatchMedia, type FetchedMedia } from "./types";

/**
 * One picture, several files. A site offers the same picture in several sizes (a feed's enclosure,
 * the page's lead image, a `srcset`), each with its own link and its own bytes, so each would be
 * stored as its own asset. This file says when two links or two stored items are one picture:
 * before the fetch from the link alone, afterwards from the perceptual hash as well.
 */

/** Query parameters that only ask for another size or encoding of one picture. */
const SIZING = new Set([
  "w",
  "h",
  "width",
  "height",
  "q",
  "quality",
  "f",
  "fm",
  "format",
  "fit",
  "resize",
  "crop",
  "auto",
  "dpr",
  "zoom",
  "strip",
  "ssl",
]);
/** WordPress writes a resized copy as `name-1024x637.jpg`, and a capped original as `name-scaled.jpg`. */
const SIZE_SUFFIX = /-(\d{2,5})x\d{2,5}(?=\.[a-z0-9]+$)/i;
const SCALED_SUFFIX = /-scaled(?=\.[a-z0-9]+$)/i;

/**
 * The picture a link names, whatever size of it the link asks for, and the width it asks for when
 * it says one. Two links with one key are one picture in two sizes.
 */
export function pictureKey(url: string): { key: string; width?: number } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { key: url };
  }
  let width: number | undefined;
  const suffix = u.pathname.match(SIZE_SUFFIX);
  if (suffix) width = Number(suffix[1]);
  const path = u.pathname.replace(SIZE_SUFFIX, "").replace(SCALED_SUFFIX, "");
  const rest: string[] = [];
  for (const [name, value] of u.searchParams) {
    const n = name.toLowerCase();
    if (!SIZING.has(n)) rest.push(`${name}=${value}`);
    else if ((n === "w" || n === "width") && /^\d{2,5}$/.test(value)) width = Number(value);
  }
  rest.sort();
  return {
    key: `${u.host}${path}${rest.length ? `?${rest.join("&")}` : ""}`,
    ...(width ? { width } : {}),
  };
}

/** Wide enough to read, small enough to stay under the size limit. */
const GOOD_MIN = 800;
const GOOD_MAX = 1600;

/**
 * Which size to fetch, higher is better: one in the good range (the widest), then the link that
 * names no size (the original), then one above the range (the narrowest), then a small one.
 */
function sizeRank(width: number | undefined): [number, number] {
  if (width === undefined) return [2, 0];
  if (width >= GOOD_MIN && width <= GOOD_MAX) return [3, width];
  if (width > GOOD_MAX) return [1, -width];
  return [0, width];
}

const outranks = (a: number | undefined, b: number | undefined) => {
  const [x, y] = [sizeRank(a), sizeRank(b)];
  return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1];
};

/**
 * One item per picture: links that differ only in the size they ask for are one item, at the
 * place and with the kind of the first, with the link of the best size.
 */
export function collapseSizeVariants(items: readonly FetchedMedia[]): FetchedMedia[] {
  const out: FetchedMedia[] = [];
  const at = new Map<string, { index: number; width: number | undefined }>();
  for (const m of items) {
    const { key, width } = pictureKey(m.url);
    const seen = at.get(key);
    if (!seen) {
      at.set(key, { index: out.length, width });
      out.push(m);
    } else if (outranks(width, seen.width)) {
      out[seen.index] = { ...out[seen.index]!, url: m.url };
      seen.width = width;
    }
  }
  return out;
}

const usableHash = (m: DispatchMedia) => !!m.phash && !isFlatHash(m.phash);

/**
 * Two stored items of one post are one picture: the same bytes, or hashes `samePhoto` calls one
 * photo. The link decides only where a hash cannot (a format that is not decoded, a flat picture).
 */
function sameStored(a: DispatchMedia, b: DispatchMedia): boolean {
  if (a.asset === b.asset) return true;
  if (usableHash(a) && usableHash(b)) return samePhoto(a.phash, b.phash);
  return pictureKey(a.url).key === pictureKey(b.url).key;
}

const area = (m: DispatchMedia) => (m.width ?? 0) * (m.height ?? 0);

type PostImages = Pick<RawDispatch, "media" | "imageText">;
export interface ImagePatch {
  media: DispatchMedia[];
  imageText?: ImageText[] | undefined;
}

/** The post's image text without what was read in `gone` assets; {} when none of it was. */
const textWithout = (d: PostImages, gone: ReadonlySet<string>): Pick<ImagePatch, "imageText"> => {
  if (!d.imageText?.some((e) => gone.has(e.asset))) return {};
  const rest = d.imageText.filter((e) => !gone.has(e.asset));
  return { imageText: rest.length ? rest : undefined };
};

/**
 * A post that holds one picture in several sizes keeps one of them: the one a model has read text
 * in, else one that is evidence, else the largest. The others leave the post (their bytes are then
 * unreferenced, and the sweep deletes them). Null when the post holds no picture twice.
 */
export function foldSamePicture(d: PostImages): { patch: ImagePatch; dropped: number } | null {
  const media = d.media ?? [];
  const groups: number[][] = [];
  media.forEach((m, i) => {
    if (!m.asset) return;
    const mine = groups.filter((g) => g.some((j) => sameStored(media[j]!, m)));
    if (mine.length === 0) groups.push([i]);
    else {
      // An item that matches two groups joins them: "the same picture" is transitive here.
      mine[0]!.push(i, ...mine.slice(1).flat());
      for (const g of mine.slice(1)) groups.splice(groups.indexOf(g), 1);
    }
  });
  const read = new Set((d.imageText ?? []).map((e) => e.asset));
  const score = (i: number) => {
    const m = media[i]!;
    return [read.has(m.asset!) ? 1 : 0, isEvidence(m) ? 1 : 0, area(m), -i];
  };
  const better = (a: number, b: number) => {
    const [x, y] = [score(a), score(b)];
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return x[k]! > y[k]!;
    return false;
  };
  const drop = new Set<number>();
  for (const g of groups) {
    const keep = g.reduce((best, i) => (better(i, best) ? i : best));
    for (const i of g) if (i !== keep) drop.add(i);
  }
  if (drop.size === 0) return null;
  const kept = media.filter((_, i) => !drop.has(i));
  const still = new Set(kept.map((m) => m.asset));
  const gone = new Set([...drop].map((i) => media[i]!.asset!).filter((a) => !still.has(a)));
  return { patch: { media: kept, ...textWithout(d, gone) }, dropped: drop.size };
}

/**
 * A post without the pictures `gone` names: each such item keeps its link and kind and says
 * "removed", so no page asks for a copy that no longer exists and the fetch step never stores it
 * again. What a model read in them goes too. Null when the post carries none of them.
 */
export function unlinkImages(
  d: PostImages,
  gone: (m: DispatchMedia) => boolean,
): { patch: ImagePatch; assets: string[] } | null {
  const media = d.media ?? [];
  const assets = new Set<string>();
  const next = media.map((m): DispatchMedia => {
    if (!m.asset || !gone(m)) return m;
    assets.add(m.asset);
    return { url: m.url, kind: m.kind, error: "removed" };
  });
  if (assets.size === 0) return null;
  return { patch: { media: next, ...textWithout(d, assets) }, assets: [...assets] };
}
