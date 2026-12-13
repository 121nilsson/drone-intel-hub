import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { DispatchMedia, MediaAsset } from "@/entities/media/types";
import type { MediaStore } from "@/shared/contracts/media-store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { runMediaSweep, type SweepPosts } from "@/shared/infra/media/sweep.server";
import { setServerServices } from "@/shared/infra/server-services.server";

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
  records = new Map();
  removedBy = [];
  events = [];
  stored = [];
  flushed = 0;
  const store: MediaStore = {
    available: true,
    put: async () => {},
    get: async () => null,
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
    });
    expect(flushed).toBe(0);
  });

  it("leaves a post one size of a picture it holds in three, and keeps a different picture", async () => {
    const hash = "0306465a5612363e";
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
