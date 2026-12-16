import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { groupPhotos, startsBlurred, storedImages, unstoredCount } from "@/entities/media/gallery";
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
    const g = groupPhotos([
      post("one", "A", "2026-12-01T00:00:00Z", [pic(sha("c"))]),
      { ...post("stub", "B", "2026-12-02T00:00:00Z", [pic(sha("c"))]), status: "duplicate" },
    ]);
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
      versions: 2,
    });
  });

  it("counts one version when every post carried the same file", () => {
    const [g] = groupPhotos([
      post("one", "A", "2026-12-01T00:00:00Z", [pic(sha("c"), HASH_A)]),
      post("two", "B", "2026-12-02T00:00:00Z", [pic(sha("c"), HASH_A)]),
    ]);
    expect(g!.versions).toBe(1);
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
