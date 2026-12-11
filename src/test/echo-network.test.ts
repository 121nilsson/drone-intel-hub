import { describe, expect, it } from "vitest";
import {
  ECHO_MIN_POSTS,
  echoNetworks,
  networkIndex,
  type EchoPost,
} from "@/entities/source/echo-network";
import { outletKey } from "@/entities/source/outlet-record";

const DAY = 86_400_000;
const T0 = Date.parse("2026-11-01T00:00:00Z");
let seq = 0;
const post = (outlet: string, over: Partial<EchoPost> = {}): EchoPost => ({
  id: `${outlet}|${++seq}`,
  outlet,
  status: "processed",
  createdAt: new Date(T0 + seq * 3_600_000).toISOString(),
  text: `A distinct report number ${seq} about something else entirely.`,
  ...over,
});
const citing = (outlet: string, of: string) => post(outlet, { text: `According to ${of}, x.` });
/** Fingerprints far apart from one another, so only a deliberate copy is a near-duplicate. */
const fingerprint = (i: number) => {
  const a = Math.imul(i + 1, 0x9e3779b1) >>> 0;
  const b = Math.imul(i + 7, 0x85ebca6b) >>> 0;
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
};
const many = (n: number, make: () => EchoPost) => Array.from({ length: n }, make);

describe("echoNetworks", () => {
  it("makes A an echo of B at 30 % with at least 10 posts, and states n/N and the window", () => {
    const posts = [
      ...many(10, () => citing("Alpha", "Beta")),
      ...many(23, () => post("Alpha")),
      ...many(40, () => post("Beta")),
    ];
    const snap = echoNetworks(posts);
    expect(snap.links).toHaveLength(1);
    expect(snap.links[0]).toMatchObject({
      echo: outletKey("Alpha"),
      of: outletKey("Beta"),
      shared: 10,
      total: 33,
      windowDays: 90,
    });
    expect(snap.links[0]!.share).toBeCloseTo(10 / 33);
  });

  it("is not an echo below 30 % or below 10 posts", () => {
    const under = [...many(10, () => citing("Alpha", "Beta")), ...many(24, () => post("Alpha"))];
    expect(echoNetworks(under).links).toEqual([]); // 10 of 34 is 29.4 %
    const few = [...many(ECHO_MIN_POSTS - 1, () => citing("Alpha", "Beta"))];
    expect(echoNetworks(few).links).toEqual([]); // 100 %, but only 9 posts
  });

  it("makes no network of a one-off repost", () => {
    const original = post("Beta", { contentHash: "0123456789abcdef" });
    const repost = post("Alpha", { contentHash: "0123456789abcdef" });
    expect(echoNetworks([original, repost, ...many(5, () => post("Alpha"))]).networks).toEqual([]);
  });

  it("counts duplicate stubs and near-identical hashes, not only citations", () => {
    const posts: EchoPost[] = [];
    for (let i = 0; i < 12; i++) {
      const original = post("Beta", {
        contentHash: fingerprint(i),
      });
      posts.push(
        original,
        post("Alpha", { status: "duplicate", duplicateOf: original.id, text: "" }),
      );
    }
    const snap = echoNetworks(posts);
    expect(snap.links.map((l) => [l.echo, l.of, l.shared, l.total])).toEqual([
      [outletKey("Alpha"), outletKey("Beta"), 12, 12],
    ]);
    const hashed: EchoPost[] = [];
    for (let i = 0; i < 12; i++) {
      const h = fingerprint(i);
      hashed.push(post("Beta", { contentHash: h }), post("Gamma", { contentHash: h }));
    }
    expect(echoNetworks(hashed).links.map((l) => [l.echo, l.of])).toEqual([
      [outletKey("Gamma"), outletKey("Beta")],
    ]);
  });

  it("never counts a post against its own outlet", () => {
    const own = many(15, () => citing("Alpha", "Alpha"));
    expect(echoNetworks(own).links).toEqual([]);
  });

  it("joins A-B and B-C into one network", () => {
    const posts = [
      ...many(12, () => citing("Alpha", "Beta")),
      ...many(12, () => citing("Beta", "Gamma")),
      ...many(12, () => post("Gamma")),
      ...many(12, () => post("Delta")),
    ];
    const snap = echoNetworks(posts);
    expect(snap.networks).toHaveLength(1);
    expect(snap.networks[0]!.outlets.sort()).toEqual(
      ["Alpha", "Beta", "Gamma"].map(outletKey).sort(),
    );
    const index = networkIndex(snap.networks);
    expect(index.get(outletKey("Alpha"))).toBe(index.get(outletKey("Gamma")));
    expect(index.has(outletKey("Delta"))).toBe(false);
  });

  it("does not compare hashes of posts more than three days apart", () => {
    const posts: EchoPost[] = [];
    for (let i = 0; i < 12; i++) {
      const h = fingerprint(i);
      posts.push(
        post("Beta", { contentHash: h, createdAt: new Date(T0 + i * DAY * 10).toISOString() }),
        post("Alpha", {
          contentHash: h,
          createdAt: new Date(T0 + i * DAY * 10 + 5 * DAY).toISOString(),
        }),
      );
    }
    expect(echoNetworks(posts).links).toEqual([]);
  });
});
