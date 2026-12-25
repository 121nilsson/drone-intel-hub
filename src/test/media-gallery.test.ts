import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  groupPhotos,
  groupRecord,
  startsBlurred,
  storedImages,
  thumbCopies,
  thumbHolder,
  unstoredCount,
} from "@/entities/media/gallery";
import type { DispatchMedia, MediaAsset } from "@/entities/media/types";

// Two different, non-flat hashes: 16 bits set / 32 bits set; far apart from each other.
const HASH_A = "f0f0f0f0f0f0f0f0";
const HASH_A_NEAR = "f0f0f0f0f0f0f0f1";
const HASH_B = "0ff00ff00ff00ff0";
const FLAT = "0000000000000000";

const sha = (c: string) => c.repeat(64);
const pic = (asset: string, phash?: string): DispatchMedia => ({
  url: "https://telesco.pe/x.jpg",
  kind: "photo",
  asset,
  width: 800,
  height: 600,
  ...(phash ? { phash } : {}),
});
const post = (id: string, source: string, at: string, media: DispatchMedia[]): RawDispatch => ({
  id,
  sourceId: source,
  sourceName: source,
  externalId: id,
  url: `https://example.org/${id}`,
  text: "",
  createdAt: at,
  publishedAt: at,
  status: "processed",
  media,
});

describe("groupPhotos", () => {
  it("groups a repost with its original and picks the earliest as first seen", () => {
    const groups = groupPhotos([
      post("late", "Outlet B", "2026-12-03T10:00:00Z", [pic("b".repeat(64), HASH_A_NEAR)]),
      post("early", "Outlet A", "2026-12-01T10:00:00Z", [pic("a".repeat(64), HASH_A)]),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.firstSeen.dispatchId).toBe("early");
    expect(groups[0]!.asset).toBe("a".repeat(64));
    expect(groups[0]!.outlets).toBe(2);
    expect(groups[0]!.posts).toHaveLength(2);
  });

  it("groups the same asset even without a hash, and counts a stub as a carrier", () => {
    const stub: RawDispatch = {
      ...post("stub", "B", "2026-12-02T00:00:00Z", [pic(sha("c"))]),
      status: "duplicate",
    };
    const g = groupPhotos([post("one", "A", "2026-12-01T00:00:00Z", [pic(sha("c"))]), stub]);
    expect(g).toHaveLength(1);
    expect(g[0]!.outlets).toBe(2);
  });

  it("keeps unrelated photos apart, newest first seen first", () => {
    const g = groupPhotos([
      post("old", "A", "2026-12-01T00:00:00Z", [pic(sha("a"), HASH_A)]),
      post("new", "B", "2026-12-05T00:00:00Z", [pic(sha("b"), HASH_B)]),
    ]);
    expect(g.map((x) => x.firstSeen.dispatchId)).toEqual(["new", "old"]);
  });

  it("never groups flat hashes, only the same asset", () => {
    const g = groupPhotos([
      post("one", "A", "2026-12-01T00:00:00Z", [pic(sha("a"), FLAT)]),
      post("two", "B", "2026-12-02T00:00:00Z", [pic(sha("b"), FLAT)]),
    ]);
    expect(g).toHaveLength(2);
  });

  it("never chains two different photos through a picture between them", () => {
    // Each differs from the one before by 4 bits; the last differs from the first by 8.
    const g = groupPhotos([
      post("a", "A", "2026-12-01T00:00:00Z", [pic(sha("a"), "f0f0f0f0f0f0f0f0")]),
      post("b", "B", "2026-12-02T00:00:00Z", [pic(sha("b"), "f0f0f0f0f0f0f0ff")]),
      post("c", "C", "2026-12-03T00:00:00Z", [pic(sha("c"), "f0f0f0f0f0f0ffff")]),
    ]);
    expect(g.map((x) => x.posts.map((p) => p.dispatchId))).toEqual([["c"], ["a", "b"]]);
  });

  it("shows the largest copy and keeps the earliest post as first seen", () => {
    const small = { ...pic(sha("a"), HASH_A), width: 1000, height: 667 };
    const large = { ...pic(sha("b"), HASH_A), width: 1400, height: 933 };
    const [g] = groupPhotos([
      post("blog", "Defence Blog", "2026-12-16T09:34:54Z", [large]),
      post("die", "Defence Industry Europe", "2026-12-15T22:39:27Z", [small]),
    ]);
    expect(g).toMatchObject({
      key: sha("a"),
      asset: sha("b"),
      shownIn: { dispatchId: "blog" },
      firstSeen: { dispatchId: "die" },
      outlets: 2,
      assets: expect.objectContaining({ length: 2 }),
    });
  });

  it("counts one version when every post carried the same file", () => {
    const [g] = groupPhotos([
      post("one", "A", "2026-12-01T00:00:00Z", [pic(sha("c"), HASH_A)]),
      post("two", "B", "2026-12-02T00:00:00Z", [pic(sha("c"), HASH_A)]),
    ]);
    expect(g!.assets).toHaveLength(1);
  });

  it("leaves out images that are not evidence", () => {
    const small: DispatchMedia = { ...pic(sha("a")), width: 100, height: 100 };
    const preview: DispatchMedia = { ...pic(sha("b")), kind: "link_preview" };
    expect(groupPhotos([post("p", "A", "2026-12-01T00:00:00Z", [small, preview])])).toEqual([]);
  });
});

describe("storedImages and unstoredCount", () => {
  it("splits what the app holds from what it does not", () => {
    const d = post("p", "A", "2026-12-01T00:00:00Z", [
      pic(sha("a")),
      { url: "https://x/y.jpg", kind: "photo", error: "gone" },
    ]);
    expect(storedImages(d)).toHaveLength(1);
    expect(unstoredCount(d)).toBe(1);
  });
});

describe("startsBlurred", () => {
  const asset = (kind: "render" | "wreckage", graphic: boolean): MediaAsset =>
    ({ reading: { kind, graphic } }) as MediaAsset;
  it("blurs by default, lifts for a non-graphic render, keeps a graphic one", () => {
    expect(startsBlurred(true, undefined)).toBe(true);
    expect(startsBlurred(true, asset("render", false))).toBe(false);
    expect(startsBlurred(true, asset("wreckage", false))).toBe(true);
    expect(startsBlurred(false, undefined)).toBe(false);
    expect(startsBlurred(false, asset("wreckage", true))).toBe(true);
  });
});

describe("groupPhotos with the content comparison", () => {
  const rec = (id: string, extra: Partial<MediaAsset> = {}): [string, MediaAsset] => [
    id,
    { id, width: 800, height: 600, ...extra } as MediaAsset,
  ];
  const kind = (k: string, graphic = false) =>
    ({ kind: k, graphic, text: "", regions: [] }) as unknown as MediaAsset["reading"] & object;
  const posts = [
    post("one", "A", "2026-12-01T00:00:00Z", [pic(sha("a"), HASH_A)]),
    post("two", "B", "2026-12-02T00:00:00Z", [pic(sha("b"), HASH_B)]),
  ];

  it("shows two crops of one photo as one tile, whichever record names the other", () => {
    expect(groupPhotos(posts)).toHaveLength(2);
    for (const records of [
      new Map([rec(sha("a"), { copies: [sha("b")] }), rec(sha("b"))]),
      new Map([rec(sha("a")), rec(sha("b"), { copies: [sha("a")] })]),
    ]) {
      const g = groupPhotos(posts, records);
      expect(g).toHaveLength(1);
      expect(g[0]).toMatchObject({ outlets: 2, assets: [sha("a"), sha("b")] });
    }
  });

  it.each(["infographic", "map"])("keeps two pictures on one template apart: %s", (template) => {
    const records = new Map([
      rec(sha("a"), { copies: [sha("b")] }),
      rec(sha("b"), { copies: [sha("a")], reading: kind(template) }),
    ]);
    expect(groupPhotos(posts, records)).toHaveLength(2);
  });

  it("does not chain through a crop of a crop", () => {
    const three = [...posts, post("three", "C", "2026-12-03T00:00:00Z", [pic(sha("c"))])];
    const records = new Map([
      rec(sha("a"), { copies: [sha("b")] }),
      rec(sha("b"), { copies: [sha("a"), sha("c")] }),
      rec(sha("c"), { copies: [sha("b")] }),
    ]);
    expect(groupPhotos(three, records)).toHaveLength(2);
  });

  it("a tile carries what any copy is known by: a reading, a graphic mark, the newest thumb", () => {
    const records = new Map([
      rec(sha("a"), {
        copies: [sha("b")],
        verdicts: { d: { verdict: "fits", at: "2026-12-01T00:00:00Z" } },
      }),
      rec(sha("b"), {
        reading: kind("wreckage", true),
        verdicts: { d: { verdict: "not_this", at: "2026-12-02T00:00:00Z" } },
      }),
    ]);
    const [g] = groupPhotos(posts, records);
    expect(groupRecord(g!, records)).toMatchObject({
      id: sha("a"),
      reading: { kind: "wreckage", graphic: true },
      verdicts: { d: { verdict: "not_this" } },
    });
    // Taking the thumb back has to reach the copy that holds it.
    expect(thumbHolder(g!, "d", records)).toBe(sha("b"));
    expect(thumbCopies(g!, "d", records)).toEqual([sha("a"), sha("b")]);
    expect(thumbHolder(g!, "other", records)).toBe(sha("a"));
  });
});
