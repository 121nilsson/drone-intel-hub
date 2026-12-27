import type { ImageText, RawDispatch } from "@/entities/dispatch/types";
import { pairKey } from "./copy-work";
import { isSamePhotograph, type CropMatch } from "./crop-match";
import { isFlatHash, samePhoto } from "./phash";
import { isEvidence, type DispatchMedia, type FetchedMedia } from "./types";

/**
 * One picture, several files. A site offers the same picture in several sizes (a feed's enclosure,
 * the page's lead image, a `srcset`), each with its own link and its own bytes, so each would be
 * stored as its own asset. This file says when two links or two stored items are one picture:
 * before the fetch from the link alone, afterwards from the perceptual hash and the pixels.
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

const sameSize = (a: DispatchMedia, b: DispatchMedia) =>
  !!a.width && !!a.height && a.width === b.width && a.height === b.height;

/**
 * Two items the hash takes for one picture in two sizes, which the pixels have to confirm: what the
 * fold drops is deleted, and the hash alone took a fighter for another fighter. Two files of the
 * very same size are two pictures: charts and daily cards made from one template are alike in hash
 * and nearly alike in pixels, and differ in what they say. Two such cards in different sizes are not
 * told apart here; none of the 308 folds measured below was one.
 */
const mayBeSizes = (a: DispatchMedia, b: DispatchMedia) =>
  a.asset !== b.asset && !sameSize(a, b) && samePhoto(a.phash, b.phash);

/** The pairs of stored files in a post that have to be compared before it is folded. */
export function sizesToCompare(d: Pick<RawDispatch, "media">): [string, string][] {
  const stored = (d.media ?? []).filter((m) => m.asset);
  return stored.flatMap((a, i) =>
    stored
      .slice(i + 1)
      .filter((b) => mayBeSizes(a, b))
      .map((b): [string, string] => [a.asset!, b.asset!]),
  );
}

/**
 * The least fine structure two sizes of one picture share. Of 308 pairs the hash had folded within a
 * post, the 306 right ones share 0.86 or more and the two wrong ones 0.57 or less (2026-12-27).
 */
const SIZE_DETAIL = 0.8;
export const isSizeVariant = (m: CropMatch) => isSamePhotograph(m) && m.detail >= SIZE_DETAIL;

/**
 * Two stored items of one post are one picture: the same bytes, or a pair in `confirmed`. The link
 * decides only where a hash cannot (a picture too large to decode, a flat one).
 */
function sameStored(a: DispatchMedia, b: DispatchMedia, confirmed: ReadonlySet<string>): boolean {
  if (a.asset === b.asset) return true;
  if (usableHash(a) && usableHash(b))
    return mayBeSizes(a, b) && confirmed.has(pairKey(a.asset!, b.asset!));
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
 * `confirmed` holds the pairs of `sizesToCompare` whose pixels agree, by `pairKey`.
 */
export function foldSamePicture(
  d: PostImages,
  confirmed: ReadonlySet<string>,
): { patch: ImagePatch; dropped: number } | null {
  const media = d.media ?? [];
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
  // The best first, so each group's first is the one kept. A picture joins by matching that one, not
  // any member, and never where another file of its very size already is: two cards that both
  // resemble a smaller copy of one of them would otherwise become one.
  const drop = new Set<number>();
  const groups: DispatchMedia[][] = [];
  const stored = media.map((_, i) => i).filter((i) => media[i]!.asset);
  for (const i of stored.sort((a, b) => (better(a, b) ? -1 : 1))) {
    const m = media[i]!;
    const home = groups.find(
      ([kept, ...rest]) =>
        sameStored(kept!, m, confirmed) && !rest.some((r) => r.asset !== m.asset && sameSize(r, m)),
    );
    if (home) {
      home.push(m);
      drop.add(i);
    } else groups.push([m]);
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
