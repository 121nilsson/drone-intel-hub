import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { copyWork, pairKey } from "@/entities/media/copy-work";
import { cropMatch, isSamePhotograph, prepareImage, type Grey } from "@/entities/media/crop-match";
import type { MediaStore } from "@/shared/contracts/media-store";
import { greyImage } from "@/shared/infra/media/image-kit.server";
import { runImageCopies, takeBackCopies } from "@/shared/infra/media/image-copies.server";
import { lookupAssets } from "@/shared/infra/media/media-status.server";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { setServerServices } from "@/shared/infra/server-services.server";

/** A scene with structure at several sizes, the same for a seed; a sky over ground, like a photo. */
function scene(seed: number, w = 360, h = 240): Grey {
  let s = seed;
  const rnd = () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = y < h / 2 ? 190 : 90;
  for (let k = 0; k < 60; k++) {
    const [bx, by] = [Math.floor(rnd() * w), Math.floor(rnd() * h)];
    const [bw, bh] = [8 + Math.floor(rnd() * 50), 8 + Math.floor(rnd() * 40)];
    const v = rnd() * 255;
    for (let y = by; y < Math.min(h, by + bh); y++)
      for (let x = bx; x < Math.min(w, bx + bw); x++) d[y * w + x] = v;
  }
  return { w, h, d };
}
function crop(g: Grey, x: number, y: number, w: number, h: number): Grey {
  const d = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) d[j * w + i] = g.d[(j + y) * g.w + i + x]!;
  return { w, h, d };
}
const same = (a: Grey, b: Grey) => isSamePhotograph(cropMatch(prepareImage(a), prepareImage(b)));

describe("cropMatch", () => {
  it("finds a square crop, an off-centre crop and a darkened one, either way round", () => {
    const whole = scene(11);
    const dark = crop(whole, 30, 10, 300, 200);
    dark.d.forEach((v, i) => (dark.d[i] = v * 0.7 + 10));
    for (const c of [crop(whole, 60, 0, 240, 240), crop(whole, 0, 20, 270, 180), dark]) {
      expect(same(whole, c)).toBe(true);
      expect(same(c, whole)).toBe(true);
    }
  });

  it("keeps different pictures apart", () => {
    for (let i = 1; i <= 6; i++) expect(same(scene(i), scene(i + 100))).toBe(false);
  });

  it("keeps two skies over a horizon apart: they agree in brightness, not in detail", () => {
    const horizon = (seed: number) => {
      const g = scene(seed);
      for (let y = 0; y < g.h; y++)
        for (let x = 0; x < g.w; x++)
          g.d[y * g.w + x] = 220 - (160 * y) / g.h + (g.d[y * g.w + x]! - 128) * 0.12;
      return g;
    };
    const m = cropMatch(prepareImage(horizon(3)), prepareImage(horizon(4)));
    expect(m.score).toBeGreaterThan(0.85);
    expect(isSamePhotograph(m)).toBe(false);
  });

  it("never matches a blank picture, not even with itself", () => {
    const blank: Grey = { w: 100, h: 80, d: new Float32Array(8000).fill(200) };
    expect(same(blank, blank)).toBe(false);
  });

  it("takes a very narrow picture without failing", () => {
    const strip = crop(scene(5), 0, 100, 360, 4);
    expect(same(strip, scene(6))).toBe(false);
    expect(same({ w: 1, h: 1, d: new Float32Array(1) }, strip)).toBe(false);
  });
});

const sha = (c: string) => c.repeat(64);
const post = (id: string, day: number, droneIds: string[], assets: string[]): RawDispatch =>
  ({
    id,
    sourceId: "s",
    sourceName: "Outlet",
    url: `https://x/${id}`,
    text: "t",
    status: "processed",
    createdAt: `2026-12-0${day}T00:00:00Z`,
    publishedAt: `2026-12-0${day}T00:00:00Z`,
    droneIds,
    media: assets.map((asset) => ({ url: "u", kind: "photo", asset, width: 800, height: 600 })),
  }) as RawDispatch;

describe("copyWork", () => {
  const own = (id: string) => id;
  it("pairs the pictures that meet on a page once, under the newer one", () => {
    const work = copyWork(
      [
        post("old", 1, ["d1", "d2"], [sha("a")]),
        post("new", 2, ["d1", "d2"], [sha("b")]),
        post("elsewhere", 3, ["d3"], [sha("c")]),
        post("unfiled", 4, [], [sha("e")]),
      ],
      own,
    );
    expect(work).toEqual([{ asset: sha("b"), others: [sha("a")] }]);
  });

  it("entries merged into one share a page", () => {
    const posts = [post("x", 1, ["d1"], [sha("a")]), post("y", 2, ["d1-old"], [sha("b")])];
    expect(copyWork(posts, own)).toEqual([]);
    expect(copyWork(posts, () => "d1")).toHaveLength(1);
  });
});

describe("media:copies", () => {
  let pairs: Map<string, { a: string; b: string; same: boolean; run: string; rejected?: boolean }>;
  let events: { action: string; targetId: string; after?: unknown }[];
  let posts: RawDispatch[];
  let refuseLedger = false;
  const files = new Map<string, Uint8Array>();
  const png = async (g: Grey) =>
    new Uint8Array(
      await sharp(Uint8Array.from(g.d), { raw: { width: g.w, height: g.h, channels: 1 } })
        .png()
        .toBuffer(),
    );

  beforeEach(async () => {
    pairs = new Map();
    events = [];
    const whole = scene(21);
    files.clear();
    files.set(sha("a"), await png(whole));
    files.set(sha("b"), await png(crop(whole, 60, 0, 240, 240)));
    files.set(sha("c"), await png(scene(99)));
    posts = [post("p1", 1, ["d1"], [sha("a"), sha("c")]), post("p2", 2, ["d1"], [sha("b")])];
    setMediaStore({
      available: true,
      get: async (id: string, v: string) => (v === "original" ? (files.get(id) ?? null) : null),
    } as unknown as MediaStore);
    setServerServices({
      backend: {
        capabilities: { sql: true },
        documents: async () => ({
          load: async (c: string) =>
            c === "dispatches" ? posts.map((doc) => ({ doc, rev: 1 })) : [],
        }),
      } as never,
      ledger: {
        ...nullLedgerRepo,
        append: async (e) => {
          if (refuseLedger) throw new Error("down");
          events.push(e as never);
          return "e";
        },
      },
      media: {
        ...nullMediaRepo,
        getMany: async (ids) => ids.map((id) => ({ id }) as never),
        comparedPairs: async () => [...pairs.values()],
        savePairs: async (list, _version, run) =>
          list.forEach((p) => pairs.set(pairKey(p.a, p.b), { ...p, run })),
        copiesOf: async (ids) => {
          const out = new Map<string, string[]>();
          for (const p of pairs.values())
            if (p.same && !p.rejected && ids.includes(p.a)) out.set(p.a, [p.b]);
          return out;
        },
        rejectPairs: async (run) => {
          const hit = [...pairs.values()].filter((p) => p.run === run && p.same && !p.rejected);
          hit.forEach((p) => (p.rejected = true));
          return hit.length;
        },
      },
    });
  });
  afterEach(() => {
    setMediaStore(null);
    setServerServices(null);
    delete process.env["IMAGE_COPIES"];
  });

  it("finds the crop once, writes one event, and its undo takes the match off the page", async () => {
    const r = await runImageCopies();
    expect(r).toMatchObject({ ran: true, compared: 3, found: 1, more: false });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "image_copies_found",
      after: { pairs: [[sha("a"), sha("b")]] },
    });
    expect((await lookupAssets([sha("a")]))[0]!.copies).toEqual([sha("b")]);

    // Nothing is compared twice, and a run that finds nothing leaves no event.
    expect(await runImageCopies()).toMatchObject({ compared: 0, found: 0 });
    expect(events).toHaveLength(1);

    expect(await takeBackCopies(events[0]!.targetId)).toMatchObject({ withdrawn: true });
    expect(events[1]).toMatchObject({
      action: "image_copies_withdrawn",
      targetId: events[0]!.targetId,
    });
    expect((await lookupAssets([sha("a")]))[0]!.copies).toBeUndefined();
    expect(await takeBackCopies(events[0]!.targetId)).toMatchObject({ withdrawn: false });
  });

  it("puts no match in force that the ledger did not record, and finds it again", async () => {
    refuseLedger = true;
    await expect(runImageCopies()).rejects.toThrow("ledger");
    expect((await lookupAssets([sha("a")]))[0]!.copies).toBeUndefined();
    refuseLedger = false;
    expect(await runImageCopies()).toMatchObject({ compared: 1, found: 1 });
  });

  it("off compares nothing and the pages stop reading earlier matches", async () => {
    await runImageCopies();
    process.env["IMAGE_COPIES"] = "off";
    expect(await runImageCopies()).toMatchObject({ ran: false, compared: 0 });
    expect((await lookupAssets([sha("a")]))[0]!.copies).toBeUndefined();
  });

  it("stops on its time budget and says so", async () => {
    const r = await runImageCopies({ budgetMs: -1 });
    expect(r).toMatchObject({ ran: true, compared: 0, more: true });
    expect(r.reason).toContain("next run");
  });

  it("leaves the pairs of a picture that is gone for another run", async () => {
    files.delete(sha("c"));
    expect(await runImageCopies()).toMatchObject({ compared: 1, found: 1 });
  });

  it("greyImage refuses bytes that are no picture", async () => {
    expect(await greyImage(new TextEncoder().encode("<svg/>"))).toBeNull();
  });
});
