import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { DispatchMedia, MediaAsset } from "@/entities/media/types";
import type { MediaStore } from "@/shared/contracts/media-store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { analyseImage, MAX_DECODE_PIXELS } from "@/shared/infra/media/image-kit.server";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { runMediaSweep, type SweepPosts } from "@/shared/infra/media/sweep.server";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const hex = (c: string) => c.repeat(64);
const asset = (
  id: string,
  hoursOld: number,
  referenced: boolean,
): MediaAsset & { ref: boolean } => ({
  id,
  mime: "image/png",
  bytes: 1000,
  width: 200,
  height: 200,
  thumb: false,
  storedAt: new Date(NOW - hoursOld * 3_600_000).toISOString(),
  firstDispatchId: "d",
  ref: referenced,
});

let files: Set<string>;
let originals: Map<string, Uint8Array>;
let thumbs: Set<string>;
let fingerprints: Map<string, { phash: string; thumb: boolean }>;
let asked: number[];
let records: Map<string, MediaAsset & { ref: boolean }>;
let removedBy: [string, string][];
let events: { action: string; after?: unknown }[];
let stored: RawDispatch[];
let flushed: number;
const posts: SweepPosts = {
  list: () => stored,
  update: (id, patch) => {
    stored = stored.map((d) => (d.id === id ? { ...d, ...patch } : d));
    return stored.find((d) => d.id === id);
  },
  flush: async () => void flushed++,
};
const post = (id: string, media: DispatchMedia[], over: Partial<RawDispatch> = {}) =>
  ({ id, sourceName: "Outlet", url: `https://x/${id}`, text: "t", media, ...over }) as RawDispatch;
const item = (asset: string, width: number, over: Partial<DispatchMedia> = {}): DispatchMedia => ({
  url: `https://c.test/${asset.slice(0, 4)}-${width}.jpg`,
  kind: "enclosure",
  asset,
  width,
  height: Math.round(width * 0.6),
  ...over,
});

beforeEach(() => {
  files = new Set();
  originals = new Map();
  thumbs = new Set();
  fingerprints = new Map();
  asked = [];
  records = new Map();
  removedBy = [];
  events = [];
  stored = [];
  flushed = 0;
  const store: MediaStore = {
    available: true,
    put: async (id, variant) => void (variant === "thumb" && thumbs.add(id)),
    get: async (id, variant) => (variant === "original" ? (originals.get(id) ?? null) : null),
    remove: async (id) => void files.delete(id),
    list: async () => [...files],
  };
  setMediaStore(store);
  setServerServices({
    backend: { capabilities: { sql: true } } as never,
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e as never), "e1") },
    media: {
      ...nullMediaRepo,
      getMany: async (ids) => ids.flatMap((i) => records.get(i) ?? []),
      markRemoved: async (id, by) => void removedBy.push([id, by]),
      removedPhotos: async () =>
        [...records.values()].flatMap((a) =>
          a.removed?.by === "analyst" && a.phash ? [a.phash] : [],
        ),
      unhashed: async (mimes, maxPixels, limit) => {
        asked.push(maxPixels);
        return [...records.values()]
          .filter((a) => !a.phash && !a.removed && mimes.includes(a.mime))
          .filter((a) => a.width * a.height <= maxPixels)
          .slice(0, limit);
      },
      setFingerprint: async (id, phash, thumb) => void fingerprints.set(id, { phash, thumb }),
      // Same contract as the SQL: unreferenced, stored before the cut, bytes still present.
      orphans: async (before) =>
        [...records.values()]
          .filter((a) => !a.ref && a.storedAt < before && !a.removed)
          .map((a) => a.id),
    },
  });
});
afterEach(() => {
  setMediaStore(null);
  setServerServices(null);
  delete process.env["MEDIA_COLLECTION"];
});

describe("runMediaSweep", () => {
  it("removes only unreferenced assets older than a day and records them as swept", async () => {
    for (const a of [
      asset(hex("a"), 48, false),
      asset(hex("b"), 2, false),
      asset(hex("c"), 48, true),
    ]) {
      records.set(a.id, a);
      files.add(a.id);
    }
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r).toMatchObject({ ran: true, removed: 1, bytes: 1000, unrecorded: 0 });
    expect([...files].sort()).toEqual([hex("b"), hex("c")]);
    expect(removedBy).toEqual([[hex("a"), "sweep"]]);
  });

  it("counts files with no record and leaves them alone", async () => {
    files.add(hex("d"));
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r.unrecorded).toBe(1);
    expect(files.has(hex("d"))).toBe(true);
  });

  it("deletes the bytes a removal left behind", async () => {
    const a = {
      ...asset(hex("e"), 48, true),
      removed: { at: "2026-12-10T00:00:00.000Z", by: "analyst" },
    };
    records.set(a.id, a as never);
    files.add(a.id);
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r.leftovers).toBe(1);
    expect(files.has(a.id)).toBe(false);
    // The record is not re-marked: an analyst's removal stays an analyst's.
    expect(removedBy).toEqual([]);
  });

  it("does nothing when the switch is off", async () => {
    process.env["MEDIA_COLLECTION"] = "off";
    records.set(hex("a"), asset(hex("a"), 48, false));
    files.add(hex("a"));
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r.ran).toBe(false);
    expect(files.has(hex("a"))).toBe(true);
    expect(events).toEqual([]);
  });

  it("writes one heartbeat per run with the counts", async () => {
    records.set(hex("a"), asset(hex("a"), 48, false));
    files.add(hex("a"));
    await runMediaSweep({ now: NOW, posts });
    expect(events.map((e) => e.action)).toEqual(["media_sweep_run"]);
    expect(events[0]!.after).toEqual({
      removed: 1,
      bytes: 1000,
      unrecorded: 0,
      leftovers: 0,
      unlinked: 0,
      folded: 0,
      hashed: 0,
    });
    expect(flushed).toBe(0);
  });

  it("leaves a post one size of a picture it holds in three, and keeps a different picture", async () => {
    const hash = "0306465a5612363e";
    for (const [id, width] of [
      ["a", 630],
      ["b", 640],
      ["c", 1200],
    ] as const)
      originals.set(hex(id), await webp(width));
    stored = [
      post("p1", [
        item(hex("a"), 630, { phash: hash, kind: "lead" }),
        item(hex("b"), 640, { phash: hash }),
        item(hex("c"), 1200, { phash: hash, kind: "lead" }),
        item(hex("d"), 800, { phash: "79565c6b698965e7" }),
      ]),
    ];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r).toMatchObject({ folded: 2, unlinked: 0 });
    expect(stored[0]!.media!.map((m) => m.asset)).toEqual([hex("c"), hex("d")]);
    expect(flushed).toBe(1);
  });

  it("keeps two pictures with one hash when their pixels differ or a file is missing", async () => {
    const hash = "0306465a5612363e";
    originals.set(hex("a"), await webp(630));
    originals.set(hex("b"), await webp(1200, 23));
    stored = [
      post("differ", [item(hex("a"), 630, { phash: hash }), item(hex("b"), 1200, { phash: hash })]),
      post("gone", [item(hex("a"), 630, { phash: hash }), item(hex("c"), 1200, { phash: hash })]),
    ];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r).toMatchObject({ folded: 0 });
    expect(stored.map((d) => d.media!.length)).toEqual([2, 2]);
  });

  it("takes a picture an analyst removed off every post, in the size removed and in others", async () => {
    const hash = "39196b2b9d8fd705";
    records.set(hex("a"), {
      ...asset(hex("a"), 48, true),
      phash: hash,
      removed: { at: "2026-12-10T00:00:00.000Z", by: "analyst" },
    });
    // A format that is not decoded has no hash: only the same bytes are the same picture.
    records.set(hex("e"), {
      ...asset(hex("e"), 48, true),
      removed: { at: "2026-12-10T00:00:00.000Z", by: "analyst" },
    });
    stored = [
      post("p1", [item(hex("a"), 630, { phash: hash })], {
        imageText: [{ asset: hex("a"), text: "AD", model: "m", at: "t" }],
      }),
      post("p2", [item(hex("b"), 1200, { phash: hash }), item(hex("c"), 800)]),
      post("p3", [item(hex("e"), 676), item(hex("f"), 676)]),
    ];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r).toMatchObject({ unlinked: 3, folded: 0 });
    expect(stored[0]!.media).toEqual([
      { url: "https://c.test/aaaa-630.jpg", kind: "enclosure", error: "removed" },
    ]);
    expect(stored[0]!.imageText).toBeUndefined();
    expect(stored[1]!.media!.map((m) => m.asset ?? m.error)).toEqual(["removed", hex("c")]);
    expect(stored[2]!.media!.map((m) => m.asset ?? m.error)).toEqual(["removed", hex("f")]);
  });
});

/** One photograph as an outlet's CDN serves it: WebP, at the width asked for. `wave` is another one. */
async function webp(width: number, wave = 61): Promise<Uint8Array> {
  const w = 1400;
  const h = 933;
  const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      px[i] = Math.round(128 + 100 * Math.sin(x / wave) * Math.cos(y / 47));
      px[i + 1] = (x * 255) / w;
      px[i + 2] = (y * 255) / h;
    }
  const img = sharp(Buffer.from(px), { raw: { width: w, height: h, channels: 3 } });
  return new Uint8Array(await img.resize(width).webp({ quality: 80 }).toBuffer());
}

describe("runMediaSweep hashing files stored before their format was decoded", () => {
  const webpAsset = (id: string, width: number) => ({
    ...asset(id, 48, true),
    mime: "image/webp" as const,
    width,
    height: Math.round(width * 0.666),
  });

  it("hashes a stored WebP, writes its thumbnail and puts the hash on every post carrying it", async () => {
    records.set(hex("a"), webpAsset(hex("a"), 1400));
    originals.set(hex("a"), await webp(1400));
    stored = [
      post("blog", [item(hex("a"), 1400)]),
      post("die", [item(hex("a"), 1400)]),
      post("other", [item(hex("b"), 800, { phash: "79565c6b698965e7" })]),
    ];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r.hashed).toBe(1);
    const fp = fingerprints.get(hex("a"));
    expect(fp?.phash).toMatch(/^[0-9a-f]{16}$/);
    expect(fp?.thumb).toBe(true);
    expect(thumbs.has(hex("a"))).toBe(true);
    expect(stored.slice(0, 2).map((d) => d.media![0]!.phash)).toEqual([fp!.phash, fp!.phash]);
    expect(stored[2]!.media![0]!.phash).toBe("79565c6b698965e7");
    expect(flushed).toBe(1);
  });

  it("folds a post that carried one WebP picture in two sizes, once both have a hash", async () => {
    records.set(hex("a"), webpAsset(hex("a"), 1400));
    records.set(hex("b"), webpAsset(hex("b"), 1000));
    originals.set(hex("a"), await webp(1400));
    originals.set(hex("b"), await webp(1000));
    stored = [post("p", [item(hex("b"), 1000), item(hex("a"), 1400)])];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r).toMatchObject({ hashed: 2, folded: 1 });
    expect(stored[0]!.media!.map((m) => m.asset)).toEqual([hex("a")]);
  });

  it("takes a WebP copy of a photo an analyst removed off the post once it has a hash", async () => {
    const removedHash = await hashOf(await webp(1400));
    records.set(hex("r"), {
      ...asset(hex("r"), 48, true),
      phash: removedHash,
      removed: { at: "2026-12-10T00:00:00.000Z", by: "analyst" },
    });
    records.set(hex("b"), webpAsset(hex("b"), 1000));
    originals.set(hex("b"), await webp(1000));
    stored = [post("p", [item(hex("b"), 1000)])];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r).toMatchObject({ hashed: 1, unlinked: 1 });
    expect(stored[0]!.media![0]!.error).toBe("removed");
  });

  it("never asks for a file over the decode cap, so it takes no place in the run", async () => {
    records.set(hex("a"), webpAsset(hex("a"), 7536));
    records.set(hex("b"), webpAsset(hex("b"), 1000));
    originals.set(hex("b"), await webp(1000));
    const r = await runMediaSweep({ now: NOW, posts });
    expect(asked).toEqual([MAX_DECODE_PIXELS]);
    expect(r.hashed).toBe(1);
    expect([...fingerprints.keys()]).toEqual([hex("b")]);
  });

  it("leaves a file it cannot decode unhashed and the posts untouched", async () => {
    records.set(hex("a"), webpAsset(hex("a"), 1400));
    const bad = (await webp(1400)).slice(0, 200);
    for (let i = 40; i < bad.length; i++) bad[i] = 0xaa;
    originals.set(hex("a"), bad);
    stored = [post("p", [item(hex("a"), 1400)])];
    const r = await runMediaSweep({ now: NOW, posts });
    expect(r.hashed).toBe(0);
    expect(fingerprints.size).toBe(0);
    expect(stored[0]!.media![0]!.phash).toBeUndefined();
    expect(flushed).toBe(0);
  });
});

async function hashOf(b: Uint8Array): Promise<string> {
  const r = await analyseImage(b);
  if ("error" in r || !r.phash) throw new Error("no hash");
  return r.phash;
}

describe("posts older than the ones the store loads", () => {
  it("takes a removed picture off them too, and leaves the other old posts unread", async () => {
    const A = hex("a");
    records.set(A, { ...asset(A, 90, true), removed: { at: "x", by: "analyst" } });
    const old = post("old", [item(A, 800)], { createdAt: "2026-11-01T00:00:00Z" });
    const other = post("other", [item(hex("b"), 800)], { createdAt: "2026-11-01T00:00:00Z" });
    const loaded: string[][] = [];
    const written: RawDispatch[] = [];
    const services = serverServices();
    setServerServices({
      ledger: services.ledger,
      backend: {
        capabilities: { sql: true },
        documents: async () => ({
          load: async () => [],
          loadByIds: async (_c: string, ids: string[]) => {
            loaded.push(ids);
            return [old, other].filter((d) => ids.includes(d.id)).map((doc) => ({ doc, rev: 1 }));
          },
          put: async (_c: string, doc: RawDispatch) => (written.push(doc), 2),
        }),
      } as never,
      media: { ...services.media, postsWithPictures: async () => [old, other] },
    });
    expect(await runMediaSweep({ now: NOW })).toMatchObject({ unlinked: 1 });
    expect(loaded).toEqual([["old"]]);
    expect(written).toHaveLength(1);
    expect(written[0]!.media).toEqual([expect.objectContaining({ error: "removed" })]);
  });
});
