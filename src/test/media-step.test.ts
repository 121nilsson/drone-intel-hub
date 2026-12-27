import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  isUnfetched,
  mediaWork,
  photoDuplicateOf,
  repostsToCompare,
  unfetchedIndices,
} from "@/entities/media/media-step";
import { pairKey } from "@/entities/media/copy-work";
import { MAX_MEDIA_ATTEMPTS, MAX_MEDIA_PER_POST, type DispatchMedia } from "@/entities/media/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const link = (n: number, over: Partial<DispatchMedia> = {}): DispatchMedia => ({
  url: `https://img.example.org/${n}.jpg`,
  kind: "photo",
  ...over,
});
const post = (id: string, over: Partial<RawDispatch> = {}): RawDispatch =>
  ({
    id,
    sourceId: "s",
    sourceName: "S",
    externalId: id,
    url: `https://x/${id}`,
    text: "",
    createdAt: ago(1),
    status: "pending",
    mediaLed: true,
    media: [link(1)],
    ...over,
  }) as RawDispatch;

describe("which items are unfetched", () => {
  it("skips stored items, final errors and the attempt limit; retries timeouts", () => {
    expect(isUnfetched(link(1))).toBe(true);
    expect(isUnfetched(link(1, { asset: "a".repeat(64) }))).toBe(false);
    for (const error of [
      "blocked",
      "gone",
      "too_large",
      "not_image",
      "too_small",
      "too_many_pixels",
      "removed",
    ] as const)
      expect(isUnfetched(link(1, { error }))).toBe(false);
    for (const error of ["timeout", "failed", "budget"] as const)
      expect(isUnfetched(link(1, { error, attempts: 1 }))).toBe(true);
    expect(isUnfetched(link(1, { error: "failed", attempts: MAX_MEDIA_ATTEMPTS }))).toBe(false);
  });

  it("puts link previews last and keeps at most MAX_MEDIA_PER_POST", () => {
    const media = [
      link(0, { kind: "link_preview" }),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => link(n)),
    ];
    const idx = unfetchedIndices({ media });
    expect(idx).toHaveLength(MAX_MEDIA_PER_POST);
    expect(idx).not.toContain(0);
    expect(unfetchedIndices({ media: [link(0, { kind: "link_preview" }), link(1)] })).toEqual([
      1, 0,
    ]);
  });
});

describe("mediaWork", () => {
  const all = [
    post("pending-led"),
    post("pending-text", { mediaLed: undefined, text: "x".repeat(300) }),
    post("processed", { status: "processed", mediaLed: undefined, text: "drone report" }),
    post("old-processed", { status: "processed", createdAt: ago(24 * 5) }),
    post("duplicate", { status: "duplicate" }),
    post("failed", { status: "failed" }),
    post("irrelevant", { status: "irrelevant", processedAt: ago(2), text: "weather" }),
    post("stored", { status: "processed", media: [link(1, { asset: "a".repeat(64) })] }),
  ];
  const ids = (xs: RawDispatch[]) => xs.map((d) => d.id);

  it("before analysis picks only pending media-led posts", () => {
    expect(ids(mediaWork(all, "before_analysis", NOW))).toEqual(["pending-led"]);
  });

  it("before analysis honours the relevance test unless a reading could rescue the post", () => {
    expect(mediaWork(all, "before_analysis", NOW, () => false)).toEqual([]);
    expect(
      ids(mediaWork(all, "before_analysis", NOW, () => false, { readingEnabled: true })),
    ).toEqual(["pending-led"]);
  });

  it("after analysis picks young processed posts only", () => {
    expect(ids(mediaWork(all, "after_analysis", NOW))).toEqual(["processed"]);
  });

  it("never picks duplicate, failed or (without a reading) irrelevant posts", () => {
    for (const phase of ["before_analysis", "after_analysis"] as const) {
      const got = ids(mediaWork(all, phase, NOW, () => true));
      expect(got).not.toContain("duplicate");
      expect(got).not.toContain("failed");
      expect(got).not.toContain("irrelevant");
    }
  });

  it("with a reading, picks a media-led irrelevant post whose text has not expired", () => {
    expect(
      ids(mediaWork(all, "after_analysis", NOW, undefined, { readingEnabled: true })),
    ).toContain("irrelevant");
    const expired = post("exp", { status: "irrelevant", processedAt: ago(24 * 20), text: "x" });
    expect(
      mediaWork([expired], "after_analysis", NOW, undefined, { readingEnabled: true }),
    ).toEqual([]);
  });

  it("lists the newest first", () => {
    const a = post("a", { publishedAt: ago(10) });
    const b = post("b", { publishedAt: ago(2) });
    expect(ids(mediaWork([a, b], "before_analysis", NOW))).toEqual(["b", "a"]);
  });
});

describe("photoDuplicateOf", () => {
  // Two different, non-flat 64-bit hashes (about 30 bits apart).
  const H1 = "a5c3f0963c5aa5c3";
  const H2 = "0f1e2d3c4b5a6978";
  const H1_NEAR = "a5c3f0963c5aa5c2";
  const ev = (asset: string, phash: string, over: Partial<DispatchMedia> = {}): DispatchMedia =>
    link(1, { asset: asset.repeat(64).slice(0, 64), phash, width: 800, height: 600, ...over });
  const first = post("first", {
    status: "processed",
    publishedAt: ago(48),
    media: [ev("a", H1)],
  });

  /** The fold when the pixels agree about every pair the hash proposes. */
  const foldOf = (p: RawDispatch, others: RawDispatch[]) =>
    photoDuplicateOf(
      p,
      others,
      new Set(repostsToCompare(p, others).map(([a, b]) => pairKey(a, b))),
    );
  const id = (c: string) => c.repeat(64);

  it("is false for a near hash the pixels do not confirm", () => {
    const repost = post("re", { publishedAt: ago(2), media: [ev("b", H1_NEAR)] });
    expect(repostsToCompare(repost, [first])).toEqual([[id("b"), id("a")]]);
    expect(photoDuplicateOf(repost, [first], new Set())).toBeNull();
    expect(photoDuplicateOf(repost, [first], new Set([pairKey(id("a"), id("c"))]))).toBeNull();
  });

  it("takes the confirmed picture, not the first with a near hash", () => {
    const cards = { ...first, media: [ev("c", H1_NEAR), ev("a", H1)] };
    const repost = post("re", { publishedAt: ago(2), media: [ev("b", H1)] });
    expect(repostsToCompare(repost, [cards])).toHaveLength(2);
    const d = photoDuplicateOf(repost, [cards], new Set([pairKey(id("b"), id("a"))]));
    expect(d?.media[0]!.asset).toBe(id("a"));
  });

  it("goes on to a later post when the first one's picture is another", () => {
    const second = post("second", {
      status: "processed",
      publishedAt: ago(24),
      media: [ev("c", H1)],
    });
    const repost = post("re", { publishedAt: ago(2), media: [ev("b", H1)] });
    const d = photoDuplicateOf(repost, [first, second], new Set([pairKey(id("b"), id("c"))]));
    expect(d?.of.id).toBe("second");
  });

  it("asks for no comparison where none can decide", () => {
    // The same bytes, a post with another picture beside it, words of its own, and a later post.
    const same = post("same", { publishedAt: ago(2), media: [ev("a", H1)] });
    const more = post("more", { publishedAt: ago(2), media: [ev("b", H1), ev("c", H2)] });
    const says = post("says", { publishedAt: ago(2), text: "a Geran-3", media: [ev("b", H1)] });
    const older = post("older", { publishedAt: ago(60), media: [ev("b", H1)] });
    for (const p of [same, more, says, older]) expect(repostsToCompare(p, [first])).toEqual([]);
  });

  it("is true for a repost with the same asset, naming the canonical asset", () => {
    const repost = post("re", { publishedAt: ago(2), media: [ev("a", H1)] });
    const d = foldOf(repost, [first, repost]);
    expect(d?.of.id).toBe("first");
    expect(d?.media[0]!.asset).toBe("a".repeat(64));
  });

  it("is true for a recompressed copy and takes the canonical's asset", () => {
    const repost = post("re", { publishedAt: ago(2), media: [ev("b", H1_NEAR)] });
    const d = foldOf(repost, [first]);
    expect(d?.of.id).toBe("first");
    expect(d?.media[0]!.asset).toBe("a".repeat(64));
    expect(d?.media[0]!.phash).toBe(H1_NEAR);
  });

  it("is false outside the window", () => {
    const old = post("old", {
      status: "processed",
      publishedAt: ago(24 * 30),
      media: [ev("a", H1)],
    });
    const repost = post("re", { publishedAt: ago(2), media: [ev("b", H1)] });
    expect(foldOf(repost, [old])).toBeNull();
  });

  it("is false when only one of two photos matches", () => {
    const repost = post("re", {
      publishedAt: ago(2),
      media: [ev("a", H1), ev("c", H2, { url: "https://img.example.org/2.jpg" })],
    });
    expect(foldOf(repost, [first])).toBeNull();
  });

  it("is false for a flat hash, a small picture and a post with real text", () => {
    const flat = "0000000000000000";
    const f1 = post("f1", { publishedAt: ago(48), media: [ev("d", flat)] });
    const f2 = post("f2", { publishedAt: ago(2), media: [ev("e", flat)] });
    expect(foldOf(f2, [f1])).toBeNull();
    const small = post("small", {
      publishedAt: ago(2),
      media: [ev("b", H1, { width: 100, height: 100 })],
    });
    expect(foldOf(small, [first])).toBeNull();
    const texty = post("texty", {
      publishedAt: ago(2),
      text: "x".repeat(300),
      media: [ev("b", H1)],
    });
    expect(foldOf(texty, [first])).toBeNull();
  });

  it("folds a caption the earlier post already carries, and keeps one that adds text", () => {
    const captioned = {
      ...first,
      text: "Wreckage of a Geran-2 near Odesa. More: https://x.example/1",
    };
    const same = post("re", {
      publishedAt: ago(2),
      text: "wreckage of a GERAN-2 near Odesa!",
      media: [ev("b", H1)],
    });
    expect(foldOf(same, [captioned])?.of.id).toBe("first");
    const more = post("re", {
      publishedAt: ago(2),
      text: "This is the jet-powered Geran-3",
      media: [ev("b", H1)],
    });
    expect(foldOf(more, [captioned])).toBeNull();
    // Against an earlier post with no text, only a repost with no caption is a duplicate.
    expect(foldOf(more, [first])).toBeNull();
  });

  it("ignores later posts, duplicates and failed posts", () => {
    const repost = post("re", { publishedAt: ago(60), media: [ev("b", H1)] });
    expect(foldOf(repost, [first])).toBeNull();
    const dup = { ...first, status: "duplicate" as const };
    const failed = { ...first, status: "failed" as const };
    const later = post("re2", { publishedAt: ago(2), media: [ev("b", H1)] });
    expect(foldOf(later, [dup, failed])).toBeNull();
  });
});
