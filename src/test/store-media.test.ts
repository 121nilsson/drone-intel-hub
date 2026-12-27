import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { MAX_MEDIA_ATTEMPTS, type DispatchMedia, type MediaAsset } from "@/entities/media/types";
import { samePhoto } from "@/entities/media/phash";
import type { MediaStore, MediaVariant } from "@/shared/contracts/media-store";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { setServerServices } from "@/shared/infra/server-services.server";

const net = vi.hoisted(() => ({
  files: new Map<string, Uint8Array | { error: string }>(),
  calls: [] as string[],
}));
vi.mock("@/shared/infra/media/fetch-image.server", () => ({
  fetchImage: async (url: string) => {
    net.calls.push(url);
    const f = net.files.get(url);
    if (!f) return { ok: false, error: "gone" };
    return "error" in f ? { ok: false, error: f.error } : { ok: true, bytes: f };
  },
}));

const { storePendingMedia, mediaSummary } = await import("@/shared/infra/media/store-media.server");
const { encodePng } = await import("@/shared/infra/media/image-kit.server");
const { setMediaStore } = await import("@/shared/infra/media/select.server");

/** A 200x200 picture of random 20 px blocks; `shift` makes a recompressed copy of the same photo. */
function pic(seed: number, shift = 0): Uint8Array {
  const rgba = new Uint8Array(200 * 200 * 4);
  let s = seed * 2654435761;
  const blocks: number[] = [];
  for (let i = 0; i < 100; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    blocks.push(40 + ((s >>> 8) % 170));
  }
  for (let y = 0; y < 200; y++)
    for (let x = 0; x < 200; x++) {
      const v = blocks[Math.floor(y / 20) * 10 + Math.floor(x / 20)]! + shift;
      rgba.set([v, v, v, 255], (y * 200 + x) * 4);
    }
  return encodePng(rgba, 200, 200);
}

/** Like `pic`, with one figure of the card changed: a 16 by 10 patch in the middle of a block. */
async function nextCard(seed: number): Promise<Uint8Array> {
  const patch = await sharp({
    create: { width: 16, height: 10, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
  const card = await sharp(pic(seed))
    .composite([{ input: patch, left: 102, top: 105 }])
    .png();
  return new Uint8Array(await card.toBuffer());
}

const NOW = Date.parse("2026-12-11T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const url = (n: number) => `https://img.example.org/${n}.png`;

function memoryStore(): MediaStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    available: true,
    async put(id, v: MediaVariant, b) {
      files.set(`${id}/${v}`, b);
    },
    async get(id, v) {
      return files.get(`${id}/${v}`) ?? null;
    },
    async remove(id) {
      files.delete(`${id}/original`);
      files.delete(`${id}/thumb`);
    },
    async list() {
      return [...files.keys()].map((k) => k.split("/")[0]!);
    },
  };
}

let store: ReturnType<typeof memoryStore>;
let records: Map<string, MediaAsset>;
let restored: string[];
let posts: RawDispatch[];
const repo = {
  list: () => posts,
  update(id: string, patch: Partial<RawDispatch>) {
    posts = posts.map((d) => (d.id === id ? ({ ...d, ...patch } as RawDispatch) : d));
  },
};

const post = (
  id: string,
  over: Partial<RawDispatch> = {},
  ...media: DispatchMedia[]
): RawDispatch =>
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
    media: media.length ? media : [{ url: url(1), kind: "photo" }],
    ...over,
  }) as RawDispatch;
const get = (id: string) => posts.find((d) => d.id === id)!;

beforeEach(() => {
  net.files.clear();
  net.calls.length = 0;
  store = memoryStore();
  records = new Map();
  restored = [];
  posts = [];
  setMediaStore(store);
  setServerServices({
    backend: { capabilities: { sql: true } } as never,
    media: {
      ...nullMediaRepo,
      get: async (id) => records.get(id) ?? null,
      getMany: async (ids) => ids.flatMap((i) => records.get(i) ?? []),
      insert: async (a) => void (!records.has(a.id) && records.set(a.id, a)),
      removedPhotos: async () =>
        [...records.values()].flatMap((a) =>
          a.removed?.by === "analyst" && a.phash ? [a.phash] : [],
        ),
      restore: async (a) => {
        restored.push(a.id);
        records.set(a.id, a);
      },
      storedBytes: async () => ({
        today: [...records.values()].reduce((n, a) => n + a.bytes, 0),
        total: [...records.values()].reduce((n, a) => n + a.bytes, 0),
      }),
    },
  });
});
afterEach(() => {
  setMediaStore(null);
  setServerServices(null);
  delete process.env["MEDIA_COLLECTION"];
  delete process.env["MEDIA_DAILY_BYTES"];
});

const run = (phase: "before_analysis" | "after_analysis" = "before_analysis") =>
  storePendingMedia(repo, { phase, now: NOW });

describe("storePendingMedia preconditions", () => {
  it("fetches nothing when the switch is off", async () => {
    process.env["MEDIA_COLLECTION"] = "off";
    posts = [post("a")];
    net.files.set(url(1), pic(1));
    const r = await run();
    expect(r.ran).toBe(false);
    expect(net.calls).toEqual([]);
    expect(get("a").media![0]!.asset).toBeUndefined();
  });

  it("says why when the store is unavailable", async () => {
    setMediaStore({ ...store, available: false, unavailable: "MEDIA_DIR is not set" });
    posts = [post("a")];
    const r = await run();
    expect(r).toMatchObject({ ran: false, reason: "MEDIA_DIR is not set" });
    expect(net.calls).toEqual([]);
  });

  it("says so when there is no database", async () => {
    setServerServices({ backend: { capabilities: { sql: false } } as never });
    posts = [post("a")];
    expect((await run()).reason).toMatch(/no database/);
  });
});

describe("storePendingMedia", () => {
  it("stores a picture once and gives the second post the same asset", async () => {
    posts = [
      post("a", {
        publishedAt: ago(30),
        text: "x".repeat(300),
        mediaLed: undefined,
        status: "processed",
      }),
      post(
        "b",
        { status: "processed", mediaLed: undefined, text: "x".repeat(300) },
        { url: url(2), kind: "photo" },
      ),
    ];
    net.files.set(url(1), pic(1));
    net.files.set(url(2), pic(1));
    const r = await run("after_analysis");
    expect(r).toMatchObject({ ran: true, stored: 1, reused: 1 });
    expect(records.size).toBe(1);
    expect([...store.files.keys()].filter((k) => k.endsWith("/original"))).toHaveLength(1);
    const [a, b] = [get("a").media![0]!, get("b").media![0]!];
    expect(a.asset).toBe(b.asset);
    expect(a).toMatchObject({ mime: "image/png", width: 200, height: 200 });
    expect(a.phash).toMatch(/^[0-9a-f]{16}$/);
    expect(a.error).toBeUndefined();
    expect(mediaSummary(r)).toContain("1 stored, 1 reused");
  });

  it("never stores an asset an analyst removed", async () => {
    posts = [post("a")];
    const bytes = pic(1);
    net.files.set(url(1), bytes);
    await run();
    const id = get("a").media![0]!.asset!;
    records.set(id, { ...records.get(id)!, removed: { at: ago(1), by: "analyst" } });
    store.files.clear();
    posts = [post("c")];
    const r = await run();
    expect(r.failed.removed).toBe(1);
    expect(store.files.size).toBe(0);
    expect(get("c").media![0]).toMatchObject({ error: "removed" });
    expect(get("c").media![0]!.asset).toBeUndefined();
  });

  it("stores again an asset the sweep removed, and restores its record", async () => {
    posts = [post("a")];
    net.files.set(url(1), pic(1));
    await run();
    const id = get("a").media![0]!.asset!;
    records.set(id, { ...records.get(id)!, removed: { at: ago(1), by: "sweep" } });
    store.files.clear();
    posts = [post("c")];
    const r = await run();
    expect(r.stored).toBe(1);
    expect(restored).toEqual([id]);
    expect(store.files.has(`${id}/original`)).toBe(true);
  });

  it("stops at the daily budget with error budget and no attempt counted", async () => {
    process.env["MEDIA_DAILY_BYTES"] = "1";
    posts = [post("a")];
    net.files.set(url(1), pic(1));
    const r = await run();
    expect(r.stored).toBe(0);
    expect(r.failed.budget).toBe(1);
    const m = get("a").media![0]!;
    expect(m.error).toBe("budget");
    expect(m.attempts).toBeUndefined();
    expect(store.files.size).toBe(0);
  });

  it("counts an attempt for a failed fetch and stops retrying at the limit", async () => {
    posts = [post("a")];
    net.files.set(url(1), { error: "timeout" });
    for (let i = 0; i < MAX_MEDIA_ATTEMPTS; i++) await run();
    expect(get("a").media![0]).toMatchObject({ error: "timeout", attempts: MAX_MEDIA_ATTEMPTS });
    net.calls.length = 0;
    const r = await run();
    expect(net.calls).toEqual([]);
    expect(r.reason).toBe("nothing to fetch");
  });

  it("makes a final error final at once", async () => {
    posts = [post("a")];
    net.files.set(url(1), new TextEncoder().encode("<html>not an image</html>"));
    const r = await run();
    expect(r.failed.not_image).toBe(1);
    net.calls.length = 0;
    await run();
    expect(net.calls).toEqual([]);
  });

  it("refuses a re-encoded copy of a picture an analyst removed", async () => {
    posts = [post("a")];
    net.files.set(url(1), pic(3));
    await run();
    const id = get("a").media![0]!.asset!;
    records.set(id, { ...records.get(id)!, removed: { at: ago(1), by: "analyst" } });
    store.files.clear();
    // Other bytes, so another id: the same photo all the same.
    posts = [post("b", {}, { url: url(2), kind: "photo" })];
    net.files.set(url(2), pic(3, 1));
    const r = await run();
    expect(r.failed.removed).toBe(1);
    expect(store.files.size).toBe(0);
    expect(get("b").media![0]).toMatchObject({ error: "removed" });
  });

  it("keeps a repost whose caption says something the first post does not", async () => {
    posts = [
      post("first", { status: "processed", publishedAt: ago(40) }, { url: url(1), kind: "photo" }),
      post(
        "repost",
        { publishedAt: ago(2), text: "Geran-3 with a jet engine" },
        { url: url(2), kind: "photo" },
      ),
    ];
    net.files.set(url(1), pic(7));
    await run("after_analysis");
    net.files.set(url(2), pic(7, 1));
    const r = await run("before_analysis");
    expect(r.duplicates).toBe(0);
    expect(get("repost")).toMatchObject({ status: "pending", text: "Geran-3 with a jet engine" });
  });

  it("folds a media-led repost into the first post and keeps the canonical asset", async () => {
    posts = [
      post("first", { status: "processed", publishedAt: ago(40) }, { url: url(1), kind: "photo" }),
      post("repost", { publishedAt: ago(2) }, { url: url(2), kind: "photo" }),
    ];
    net.files.set(url(1), pic(7));
    // First is already processed: store it as the earlier post, then the repost arrives.
    await run("after_analysis");
    const canonical = get("first").media![0]!.asset!;
    net.files.set(url(2), pic(7, 1));
    const r = await run("before_analysis");
    expect(r.duplicates).toBe(1);
    const d = get("repost");
    expect(d).toMatchObject({ status: "duplicate", duplicateOf: "first", text: "" });
    expect(d.mediaLed).toBeUndefined();
    expect(d.media![0]!.asset).toBe(canonical);
    expect(d.media![0]!.phash).toBeDefined();
  });

  describe("a media-led post whose picture has a near hash", () => {
    const second = async (bytes: Uint8Array) => {
      posts = [
        post("first", { status: "processed", publishedAt: ago(40) }),
        post("next", { publishedAt: ago(2) }, { url: url(2), kind: "photo" }),
      ];
      net.files.set(url(1), pic(7));
      await run("after_analysis");
      net.files.set(url(2), bytes);
      const r = await run("before_analysis");
      const [a, b] = [get("first").media![0]!, get("next").media![0]!];
      return { r, a, b, next: get("next") };
    };

    it("keeps today's card beside yesterday's on the same template", async () => {
      const { r, a, b, next } = await second(await nextCard(7));
      expect(samePhoto(a.phash, b.phash)).toBe(true);
      expect(r.duplicates).toBe(0);
      expect(next).toMatchObject({ status: "pending", mediaLed: true });
      expect(b.asset).not.toBe(a.asset);
    });

    it("leaves a post that was analysed while its picture was compared", async () => {
      const read = store.get.bind(store);
      vi.spyOn(store, "get").mockImplementation(async (id, v) => {
        repo.update("next", { status: "processed" });
        return read(id, v);
      });
      const { r, next } = await second(pic(7, 1));
      expect(r.duplicates).toBe(0);
      expect(next.status).toBe("processed");
      vi.restoreAllMocks();
    });

    it("folds a smaller, recompressed copy", async () => {
      const small = await sharp(pic(7)).resize(420).jpeg({ quality: 70 }).toBuffer();
      const { r, a, b } = await second(new Uint8Array(small));
      expect(r.duplicates).toBe(1);
      expect(b.asset).toBe(a.asset);
    });

    it("keeps the post when a file cannot be read back or is gone", async () => {
      const get = vi.spyOn(store, "get").mockRejectedValue(new Error("EIO"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const broken = await second(pic(7, 1));
      expect(broken.r).toMatchObject({ stored: 1, duplicates: 0 });
      expect(broken.next.status).toBe("pending");
      expect(broken.b.asset).toBeDefined();
      expect(warn).toHaveBeenCalled();
      get.mockResolvedValue(null);
      expect((await second(pic(7, 2))).r.duplicates).toBe(0);
      vi.restoreAllMocks();
    });
  });

  describe("a post with two links to look-alike pictures", () => {
    const two = async (second: Uint8Array) => {
      posts = [post("p", {}, { url: url(1), kind: "photo" }, { url: url(2), kind: "photo" })];
      net.files.set(url(1), pic(7));
      net.files.set(url(2), second);
      await run("before_analysis");
      return get("p").media!;
    };
    const larger = async () => new Uint8Array(await sharp(pic(7)).resize(400).png().toBuffer());

    it("keeps the larger of one picture in two sizes", async () => {
      expect((await two(await larger())).map((m) => [m.url, m.width])).toEqual([[url(2), 400]]);
    });
    it("keeps both when they are of the very same size", async () => {
      expect(await two(pic(7, 1))).toHaveLength(2);
    });
    it("keeps both, and what was fetched, when a file cannot be read back", async () => {
      vi.spyOn(store, "get").mockRejectedValue(new Error("EIO"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const media = await two(await larger());
      expect(media.map((m) => !!m.asset)).toEqual([true, true]);
      expect(warn).toHaveBeenCalled();
      vi.restoreAllMocks();
    });
  });

  it("does not fold two different photos", async () => {
    posts = [
      post("first", { status: "processed", publishedAt: ago(40) }, { url: url(1), kind: "photo" }),
      post("other", { publishedAt: ago(2) }, { url: url(2), kind: "photo" }),
    ];
    net.files.set(url(1), pic(7));
    net.files.set(url(2), pic(8));
    await run("after_analysis");
    const r = await run("before_analysis");
    expect(r.duplicates).toBe(0);
    expect(get("other").status).toBe("pending");
  });

  it("stops at maxImages", async () => {
    posts = [1, 2, 3].map((n) => post(`p${n}`, {}, { url: url(n), kind: "photo" }));
    for (const n of [1, 2, 3]) net.files.set(url(n), pic(n));
    const r = await storePendingMedia(repo, { phase: "before_analysis", now: NOW, maxImages: 2 });
    expect(r.stored).toBe(2);
  });
});
