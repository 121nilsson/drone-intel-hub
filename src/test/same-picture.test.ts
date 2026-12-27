import { describe, expect, it } from "vitest";
import type { ImageText } from "@/entities/dispatch/types";
import { dedupeMedia } from "@/entities/media/collect-media";
import { pairKey } from "@/entities/media/copy-work";
import {
  collapseSizeVariants,
  foldSamePicture as fold,
  isSizeVariant,
  pictureKey,
  sizesToCompare,
  unlinkImages,
} from "@/entities/media/same-picture";
import type { DispatchMedia, FetchedMedia } from "@/entities/media/types";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const HASH = "0306465a5612363e";
const OTHER = "79565c6b698965e7";

const stored = (
  asset: string,
  width: number,
  over: Partial<DispatchMedia> = {},
): DispatchMedia => ({
  url: `https://c.test/${asset.slice(0, 4)}.jpg`,
  kind: "enclosure",
  asset,
  width,
  height: Math.round(width * 0.6),
  ...over,
});
const text = (asset: string): ImageText => ({ asset, text: "SN 123", model: "m", at: "t" });

describe("pictureKey", () => {
  it("is one key for a WordPress original, its resized copy and its capped copy", () => {
    const key = pictureKey("https://e.test/wp-content/uploads/2026/12/church.jpg").key;
    expect(pictureKey("https://e.test/wp-content/uploads/2026/12/church-1024x526.jpg")).toEqual({
      key,
      width: 1024,
    });
    expect(pictureKey("https://e.test/wp-content/uploads/2026/12/church-scaled.jpg").key).toBe(key);
  });
  it("ignores sizing parameters and keeps the ones that name the picture", () => {
    const a = pictureKey("https://k.test/img/ac2e.jpg?w=630&q=90&f=jpg");
    const b = pictureKey("https://k.test/img/ac2e.jpg?w=1200&q=90&f=jpg");
    expect(a.key).toBe(b.key);
    expect([a.width, b.width]).toEqual([630, 1200]);
    expect(pictureKey("https://k.test/image.php?id=1&w=630").key).not.toBe(
      pictureKey("https://k.test/image.php?id=2&w=630").key,
    );
  });
  it("keeps two different pictures apart, and a link that is not a URL as it is", () => {
    expect(pictureKey("https://e.test/a.jpg").key).not.toBe(pictureKey("https://e.test/b.jpg").key);
    expect(pictureKey("not a url")).toEqual({ key: "not a url" });
  });
});

describe("collapseSizeVariants", () => {
  const kinds = (items: FetchedMedia[]) => items.map((m) => `${m.kind} ${m.url}`);
  it("fetches one size of three, at the place and with the kind of the first", () => {
    const out = collapseSizeVariants([
      { url: "https://k.test/img/ac2e.jpg?w=630&q=90&f=jpg", kind: "lead" },
      { url: "https://k.test/img/ac2e.jpg?w=640&q=90&f=jpg", kind: "enclosure" },
      { url: "https://k.test/other.jpg", kind: "inline" },
      { url: "https://k.test/img/ac2e.jpg?w=1200&q=90&f=jpg", kind: "lead" },
    ]);
    expect(kinds(out)).toEqual([
      "lead https://k.test/img/ac2e.jpg?w=1200&q=90&f=jpg",
      "inline https://k.test/other.jpg",
    ]);
  });
  it("prefers a readable size to an original of unknown size, and the original to a thumbnail", () => {
    const original = "https://e.test/up/church.jpg";
    expect(
      collapseSizeVariants([
        { url: original, kind: "lead" },
        { url: "https://e.test/up/church-1024x526.jpg", kind: "enclosure" },
      ])[0]!.url,
    ).toBe("https://e.test/up/church-1024x526.jpg");
    expect(
      collapseSizeVariants([
        { url: "https://e.test/up/church-300x200.jpg", kind: "enclosure" },
        { url: original, kind: "lead" },
      ])[0]!.url,
    ).toBe(original);
  });
  it("is what every collector's list goes through", () => {
    const out = dedupeMedia([
      { url: "https://e.test/up/a-1024x600.jpg", kind: "enclosure" },
      { url: "https://e.test/up/a.jpg", kind: "lead" },
      { url: "https://e.test/up/a.jpg", kind: "inline" },
    ]);
    expect(out).toEqual([{ url: "https://e.test/up/a-1024x600.jpg", kind: "enclosure" }]);
  });
});

/** The fold when the pixels agree in every pair they are asked about. */
const foldSamePicture = (d: Parameters<typeof fold>[0]) =>
  fold(d, new Set(sizesToCompare(d).map(([a, b]) => pairKey(a, b))));

describe("foldSamePicture", () => {
  it("keeps two pictures the hash takes for one when the pixels do not agree", () => {
    const media = [stored(A, 1600, { phash: HASH }), stored(B, 3320, { phash: HASH })];
    expect(sizesToCompare({ media })).toEqual([[A, B]]);
    expect(fold({ media }, new Set())).toBeNull();
    expect(foldSamePicture({ media })?.dropped).toBe(1);
  });
  it("keeps two files of the very same size, which are two charts from one template", () => {
    const media = [stored(A, 1024, { phash: HASH }), stored(B, 1024, { phash: HASH })];
    expect(sizesToCompare({ media })).toEqual([]);
    expect(fold({ media }, new Set([pairKey(A, B)]))).toBeNull();
  });
  it("does not join two cards through a smaller copy that resembles both", () => {
    const media = [
      stored(A, 1024, { phash: HASH }),
      stored(B, 1024, { phash: HASH }),
      stored(C, 640, { phash: HASH }),
    ];
    const r = foldSamePicture({ media });
    expect(r?.patch.media.map((m) => m.asset)).toEqual([A, B]);
    // Also when the smaller one is kept because a model has read text in it.
    const read = foldSamePicture({ media, imageText: [text(C)] });
    expect(read?.patch.media.map((m) => m.asset)).toEqual([B, C]);
  });
  it("asks for nearly the same fine structure: a chart on the same ring is not another size", () => {
    expect(isSizeVariant({ score: 0.98, detail: 0.86, cover: 0.9 })).toBe(true);
    expect(isSizeVariant({ score: 0.91, detail: 0.57, cover: 1 })).toBe(false);
  });
  it("keeps the largest of one photo in several sizes and every other picture", () => {
    const media = [
      stored(A, 630, { phash: HASH }),
      stored(B, 1200, { phash: HASH }),
      stored(C, 800, { phash: OTHER }),
      { url: "https://c.test/x.jpg", kind: "inline" as const, error: "gone" as const },
    ];
    const r = foldSamePicture({ media });
    expect(r?.dropped).toBe(1);
    expect(r?.patch.media).toEqual([media[1], media[2], media[3]]);
  });
  it("keeps the size a model read text in, and drops only text of a size that left", () => {
    const media = [stored(A, 630, { phash: HASH }), stored(B, 1200, { phash: HASH })];
    const read = foldSamePicture({ media, imageText: [text(A)] });
    expect(read?.patch.media.map((m) => m.asset)).toEqual([A]);
    expect(read?.patch).not.toHaveProperty("imageText");
    const both = foldSamePicture({ media, imageText: [text(A), text(B)] });
    expect(both?.patch.media.map((m) => m.asset)).toEqual([B]);
    expect(both?.patch.imageText).toEqual([text(B)]);
  });
  it("goes by the link only where a hash cannot say", () => {
    const sized = (asset: string, w: number, over: Partial<DispatchMedia> = {}) =>
      stored(asset, w, { url: `https://e.test/up/horse-${w}x${w}.webp`, ...over });
    // No hash (a format that is not decoded): the same link in two sizes is one picture.
    expect(foldSamePicture({ media: [sized(A, 1024), sized(B, 1400)] })?.dropped).toBe(1);
    // Two hashes that disagree outrank a link that looks like a size variant.
    expect(
      foldSamePicture({
        media: [sized(A, 1024, { phash: HASH }), sized(B, 1400, { phash: OTHER })],
      }),
    ).toBeNull();
  });
  it("is null for a post that holds no picture twice", () => {
    expect(
      foldSamePicture({ media: [stored(A, 630, { phash: HASH }), stored(B, 800)] }),
    ).toBeNull();
    expect(foldSamePicture({})).toBeNull();
  });
});

describe("unlinkImages", () => {
  it("leaves the link and the kind, says removed, and drops what was read in the picture", () => {
    const media = [stored(A, 630, { phash: HASH, mime: "image/jpeg", bytes: 10 }), stored(B, 800)];
    const r = unlinkImages({ media, imageText: [text(A), text(B)] }, (m) => m.asset === A);
    expect(r?.assets).toEqual([A]);
    expect(r?.patch.media).toEqual([
      { url: "https://c.test/aaaa.jpg", kind: "enclosure", error: "removed" },
      media[1],
    ]);
    expect(r?.patch.imageText).toEqual([text(B)]);
  });
  it("is null when the post carries none of them", () => {
    expect(unlinkImages({ media: [stored(B, 800)] }, (m) => m.asset === A)).toBeNull();
  });
});
