import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isAssetId,
  type ImageKind,
  type ImageReading,
  type MediaAsset,
} from "@/entities/media/types";
import { MAX_ASSET_LOOKUP } from "@/shared/contracts/media-report";
import type { MediaStore, MediaVariant } from "@/shared/contracts/media-store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { nullPeopleFilterRepo } from "@/shared/infra/null-repos/peopleFilter";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { serveMedia } from "@/shared/infra/media/serve-media.server";
import { encodePng } from "@/shared/infra/media/image-kit.server";
import {
  lookupAssets,
  picturePosts,
  removeImageAsset,
  setImageVerdict,
} from "@/shared/infra/media/media-status.server";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";

const ID = "a".repeat(64);
const OTHER = "b".repeat(64);
const png = encodePng(new Uint8Array(200 * 200 * 4).fill(200), 200, 200);

function memoryStore(): MediaStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const key = (id: string, v: MediaVariant) => `${id}/${v}`;
  return {
    files,
    available: true,
    async put(id, v, b) {
      files.set(key(id, v), b);
    },
    async get(id, v) {
      return files.get(key(id, v)) ?? null;
    },
    async remove(id) {
      files.delete(key(id, "original"));
      files.delete(key(id, "thumb"));
    },
    async list() {
      return [...files.keys()].map((k) => k.split("/")[0]!);
    },
  };
}

const asset = (id: string, removed?: MediaAsset["removed"]): MediaAsset => ({
  id,
  mime: "image/png",
  bytes: png.length,
  width: 200,
  height: 200,
  thumb: false,
  storedAt: "2026-12-01T00:00:00Z",
  firstDispatchId: "d1",
  ...(removed ? { removed } : {}),
});

let store: ReturnType<typeof memoryStore>;
let records: Map<string, MediaAsset>;
let events: Record<string, unknown>[];
/** Removed photographs whose copies are refused as well. */
let refused: string[];

beforeEach(() => {
  store = memoryStore();
  records = new Map();
  events = [];
  refused = [];
  setMediaStore(store);
  setServerServices({
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push({ ...e }), "e1") },
    peopleFilter: {
      ...nullPeopleFilterRepo,
      records: async () => [...records.values()].map((a) => ({ ...a, removed: !!a.removed })),
    },
    media: {
      ...nullMediaRepo,
      get: async (id) => records.get(id) ?? null,
      getMany: async (ids) => ids.flatMap((i) => records.get(i) ?? []),
      markRemoved: async (id, by, at, copies) => {
        if (copies) refused.push(id);
        const a = records.get(id);
        if (a) records.set(id, { ...a, removed: { at, by } });
      },
      setVerdict: async (id, droneId, verdict, at) => {
        const a = records.get(id);
        if (!a) return null;
        const verdicts = { ...a.verdicts };
        if (verdict) verdicts[droneId] = { verdict, at };
        else delete verdicts[droneId];
        records.set(id, { ...a, verdicts });
        return verdicts;
      },
    },
  });
});
afterEach(() => {
  setMediaStore(null);
  setServerServices(null);
});

describe("serveMedia", () => {
  it("serves the bytes with the content type read from them and the inert headers", async () => {
    await store.put(ID, "original", png);
    const res = await serveMedia(ID, "original");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("Content-Disposition")).toBe("inline");
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
  });

  it("serves the thumbnail when there is one and the original when there is not", async () => {
    await store.put(ID, "original", png);
    const thumb = encodePng(new Uint8Array(100 * 100 * 4).fill(10), 100, 100);
    expect(new Uint8Array(await (await serveMedia(ID, "thumb")).arrayBuffer())).toEqual(png);
    await store.put(ID, "thumb", thumb);
    expect(new Uint8Array(await (await serveMedia(ID, "thumb")).arrayBuffer())).toEqual(thumb);
  });

  it("answers 404 for a bad id, an unknown id and a removed asset", async () => {
    await store.put(ID, "original", png);
    expect((await serveMedia("../x", "original")).status).toBe(404);
    expect((await serveMedia(ID.toUpperCase(), "original")).status).toBe(404);
    expect((await serveMedia(OTHER, "original")).status).toBe(404);
    records.set(ID, asset(ID, { at: "2026-12-02T00:00:00Z", by: "analyst" }));
    expect((await serveMedia(ID, "original")).status).toBe(404);
  });

  it("answers 404 for stored bytes that are not an image", async () => {
    await store.put(ID, "original", new TextEncoder().encode("<html><script>1</script></html>"));
    expect((await serveMedia(ID, "original")).status).toBe(404);
  });
});

describe("media server functions", () => {
  it("removeImage marks removed, deletes the bytes and writes one image_removed event", async () => {
    records.set(ID, asset(ID));
    await store.put(ID, "original", png);
    expect(await removeImageAsset(ID)).toEqual({ ok: true, removed: [ID], posts: 0 });
    expect(records.get(ID)?.removed?.by).toBe("analyst");
    expect(await store.get(ID, "original")).toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "image_removed",
      actor: "analyst",
      targetCollection: "media",
      targetId: ID,
      reversible: false,
    });
  });

  it("removeImage takes another size of a photograph along, and nothing that only looks alike by hash", async () => {
    const [size, portrait, fighter] = ["c", "d", "e"].map((c) => c.repeat(64)) as [
      string,
      string,
      string,
    ];
    const read = (kind: ImageKind) => ({ reading: { kind } as ImageReading });
    records.set(ID, { ...asset(ID), phash: "8f3a5c71e2946b0d", ...read("people") });
    records.set(size, { ...asset(size), phash: "8f3a5c71e2946b0e" });
    // Two pictures lit in the middle on black: nearly the same hash, nothing else in common.
    records.set(portrait, { ...asset(portrait), phash: "0f0f0f0f0f0f0f2f", ...read("people") });
    records.set(fighter, { ...asset(fighter), phash: "0f0f0f0f0b0f0f0f" });
    // Two days of one daily card: the same hash, other figures.
    const [monday, tuesday] = ["1".repeat(64), "2".repeat(64)];
    for (const [day, more] of [
      [monday, read("infographic")],
      [tuesday, {}],
    ] as const)
      records.set(day, { ...asset(day), phash: "33cc5a96e1b4872d", ...more });
    for (const a of records.keys()) await store.put(a, "original", png);
    expect(await removeImageAsset(ID)).toMatchObject({ removed: [ID, size] });
    expect(await removeImageAsset(portrait)).toMatchObject({ removed: [portrait] });
    expect(await store.get(size, "original")).toBeNull();
    expect(await store.get(fighter, "original")).toEqual(png);
    expect(records.get(fighter)?.removed).toBeUndefined();
    expect(await removeImageAsset(tuesday)).toMatchObject({ removed: [tuesday] });
    expect(records.get(monday)?.removed).toBeUndefined();
    expect(refused).toEqual([ID, size, portrait]);
  });

  it("removeImage refuses a bad id and an unknown image without a ledger event", async () => {
    expect((await removeImageAsset("../x")).ok).toBe(false);
    expect((await removeImageAsset(OTHER)).ok).toBe(false);
    expect(events).toHaveLength(0);
  });

  it("fetchMediaAssets refuses a bad id and more than the cap", async () => {
    records.set(ID, asset(ID));
    expect(await lookupAssets([ID])).toHaveLength(1);
    await expect(lookupAssets([ID, "nope"])).rejects.toThrow();
    const many = Array.from({ length: MAX_ASSET_LOOKUP + 1 }, (_, i) =>
      i.toString(16).padStart(64, "0"),
    );
    expect(many.every(isAssetId)).toBe(true);
    await expect(lookupAssets(many)).rejects.toThrow();
  });

  it("setImageVerdict places a picture on one entry's page, writes one event, and is taken back", async () => {
    records.set(ID, asset(ID));
    const set = await setImageVerdict(ID, "lancet", "not_this");
    expect(set).toMatchObject({ ok: true, verdicts: { lancet: { verdict: "not_this" } } });
    expect(records.get(ID)?.removed).toBeUndefined();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "image_verdict_set",
      actorKind: "analyst",
      targetId: ID,
      category: "image_placement",
      verdict: "not_this",
      reversible: true,
      before: { droneId: "lancet", verdict: null },
      after: { droneId: "lancet", verdict: "not_this" },
    });
    // The same thumb again changes nothing and writes nothing.
    await setImageVerdict(ID, "lancet", "not_this");
    expect(events).toHaveLength(1);
    expect(await setImageVerdict(ID, "lancet", null)).toEqual({ ok: true, verdicts: {} });
    expect(events[1]).toMatchObject({ verdict: "cleared", before: { verdict: "not_this" } });
  });

  it("setImageVerdict refuses a bad id, an unknown image and a removed one without an event", async () => {
    records.set(OTHER, asset(OTHER, { at: "2026-12-02T00:00:00Z", by: "analyst" }));
    expect((await setImageVerdict("../x", "lancet", "fits")).ok).toBe(false);
    expect((await setImageVerdict(ID, "lancet", "fits")).ok).toBe(false);
    expect((await setImageVerdict(OTHER, "lancet", "fits")).ok).toBe(false);
    expect(events).toHaveLength(0);
  });
});

describe("picturePosts", () => {
  it("leaves out a removed picture that an old post still lists", async () => {
    records.set(ID, asset(ID, { at: "2026-12-02T00:00:00Z", by: "analyst" }));
    records.set(OTHER, asset(OTHER));
    // The same photo in other bytes: only its record holds the hash, and nobody marked it.
    const COPY = "c".repeat(64);
    records.set(COPY, { ...asset(COPY), phash: "0f1e2d3c4b5a6978" });
    const pic = (id: string) => ({ url: id, kind: "photo" as const, asset: id });
    const services = serverServices();
    setServerServices({
      ledger: services.ledger,
      media: {
        ...services.media,
        removedPhotos: async () => ["0f1e2d3c4b5a6978"],
        postsWithPictures: async (ids) => [
          {
            id: "p",
            sourceName: "S",
            url: "u",
            text: "t",
            createdAt: "2026-11-01T00:00:00Z",
            droneIds: [...(ids ?? [])],
            media: [pic(ID), pic(COPY), pic(OTHER)],
          },
        ],
      },
    });
    const [post] = await picturePosts(["d1", "d1"]);
    expect(post!.droneIds).toEqual(["d1"]);
    expect(post!.media!.map((m) => m.asset)).toEqual([OTHER]);
  });
});
