// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { ImageReading, MediaAsset } from "@/entities/media/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { MediaStore } from "@/shared/contracts/media-store";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const vision = vi.hoisted(() => ({
  readers: [] as { provider: string; model: string }[],
  calls: [] as Array<{ system: string; prompt: string; only?: readonly string[]; purpose: string }>,
  reply: (() => ({ ok: true, content: "", provider: "mistral", model: "pix" })) as () => unknown,
  ceilingReached: false,
}));
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  visionReaders: () => vision.readers,
  visionCompletion: async (d: (typeof vision.calls)[number]) => {
    vision.calls.push(d);
    return vision.reply();
  },
}));
vi.mock("@/shared/infra/media/image-kit.server", () => ({
  imageForModel: () => ({ mime: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }),
}));
vi.mock("@/shared/infra/media/image-reading.server", () => ({
  imageTokenBudget: async () => ({
    used: { input: vision.ceilingReached ? 9_000_000 : 0, output: 0 },
    ceiling: { input: 1_000_000, output: 100_000 },
  }),
}));
const { runImageReview, reviewCandidates } =
  await import("@/shared/infra/media/image-review.server");

const NOW = Date.parse("2026-12-11T12:00:00Z");
const hex = (c: string) => c.repeat(64);
const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "IR",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "",
    updatedAt: "",
    ...over,
  }) as Drone;

const reading = (droneId: string, over: Partial<ImageReading> = {}): ImageReading => ({
  at: "2026-12-10T10:00:00Z",
  model: "gpt-vision",
  provider: "openai",
  promptVersion: "image-read-1",
  kind: "system_photo",
  graphic: false,
  text: "",
  regions: [],
  resembles: { droneId, name: droneId.toUpperCase(), why: "FIRST-READER-WHY delta wing" },
  ...over,
});
const asset = (c: string, r: ImageReading, over: Partial<MediaAsset> = {}): MediaAsset => ({
  id: hex(c),
  mime: "image/png",
  bytes: 10,
  width: 400,
  height: 300,
  thumb: true,
  storedAt: "2026-12-09T10:00:00Z",
  firstDispatchId: "POST-TEXT-SECRET",
  reading: r,
  ...over,
});

let records: Map<string, MediaAsset>;
let events: LedgerRecord[];
let usage: Array<{ purpose: string; input: number; output: number }>;
let store: MediaStore;
let storeAvailable: boolean;

async function install() {
  const docs = new LocalStorageStore();
  await docs.seed("drones", [
    drone("shahed-136", "Shahed-136"),
    drone("lancet", "Lancet"),
    drone("orlan", "Orlan-10"),
    drone("merged", "Old", { mergedInto: "lancet" }),
  ]);
  await docs.seed("candidates", []);
  await docs.seed("dispatches", []);
  setMediaStore(store);
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => docs as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    verification: {
      ...nullVerificationRepo,
      recordUsage: async (purpose, u) => void usage.push({ purpose, ...u }),
    },
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), "e1") },
    media: {
      ...nullMediaRepo,
      get: async (id) => records.get(id) ?? null,
      withResemblance: async () =>
        [...records.values()].filter((a) => a.reading?.resembles && !a.reading.resembles.withdrawn),
      setReading: async (id, r) => {
        records.set(id, { ...records.get(id)!, reading: r });
      },
    },
  });
}

beforeEach(async () => {
  records = new Map();
  events = [];
  usage = [];
  storeAvailable = true;
  vision.calls = [];
  vision.ceilingReached = false;
  vision.readers = [
    { provider: "openai", model: "gpt-vision" },
    { provider: "mistral", model: "pix" },
  ];
  vision.reply = () => ({
    ok: true,
    content: JSON.stringify({ kind: "system_photo", graphic: false, text: [], resembles: null }),
    provider: "mistral",
    model: "pix",
  });
  store = {
    get available() {
      return storeAvailable;
    },
    put: async () => {},
    get: async () => new Uint8Array([1]),
    remove: async () => {},
    list: async () => [],
  };
  await install();
});
afterEach(() => {
  setMediaStore(null);
  setServerServices(null);
  delete process.env["IMAGE_REVIEW"];
});

const answer = (id: string | null) => () => ({
  ok: true,
  provider: "mistral",
  model: "pix",
  usage: { input: 500, output: 40 },
  content: JSON.stringify({
    kind: "system_photo",
    graphic: false,
    text: [],
    resembles: id ? { id, why: "SECOND-READER-WHY" } : null,
  }),
});

describe("runImageReview", () => {
  it("with the switch off calls nothing and writes nothing", async () => {
    process.env["IMAGE_REVIEW"] = "off";
    records.set(hex("a"), asset("a", reading("shahed-136")));
    const r = await runImageReview({ now: NOW });
    expect(r.ran).toBe(false);
    expect(vision.calls).toEqual([]);
    expect(events).toEqual([]);
    expect(records.get(hex("a"))!.reading!.resembles!.reviewed).toBeUndefined();
  });

  it("says what is missing when the media store is unavailable", async () => {
    storeAvailable = false;
    const r = await runImageReview({ now: NOW });
    expect(r.ran).toBe(false);
    expect(vision.calls).toEqual([]);
  });

  it("with one vision provider says a second provider is needed", async () => {
    vision.readers = [{ provider: "openai", model: "gpt-vision" }];
    records.set(hex("a"), asset("a", reading("shahed-136")));
    const r = await runImageReview({ now: NOW });
    expect(r).toMatchObject({ ran: false, reviewed: 0 });
    expect(r.reason).toContain("second provider");
    expect(r.reason).toContain("_VISION_MODEL");
    expect(vision.calls).toEqual([]);
  });

  it("stops at the image token ceiling", async () => {
    vision.ceilingReached = true;
    records.set(hex("a"), asset("a", reading("shahed-136")));
    const r = await runImageReview({ now: NOW });
    expect(r.ran).toBe(false);
    expect(r.reason).toContain("ceiling");
    expect(vision.calls).toEqual([]);
  });

  it("stamps agreement and writes no event", async () => {
    records.set(hex("a"), asset("a", reading("shahed-136")));
    vision.reply = answer("shahed-136");
    const r = await runImageReview({ now: NOW });
    expect(r).toMatchObject({ ran: true, reviewed: 1, kept: 1, withdrawn: 0 });
    const res = records.get(hex("a"))!.reading!.resembles!;
    expect(res.withdrawn).toBeUndefined();
    expect(res.reviewed).toMatchObject({ provider: "mistral", model: "pix", agrees: true });
    expect(events).toEqual([]);
    expect(usage).toEqual([{ purpose: "image_review", input: 500, output: 40 }]);
  });

  it("withdraws when the second reader names another entry, with one ledger event", async () => {
    records.set(hex("a"), asset("a", reading("shahed-136")));
    vision.reply = answer("lancet");
    const r = await runImageReview({ now: NOW });
    expect(r).toMatchObject({ reviewed: 1, kept: 0, withdrawn: 1 });
    const res = records.get(hex("a"))!.reading!.resembles!;
    expect(res.withdrawn).toMatchObject({ by: "second reader" });
    expect(res.withdrawn!.reason).toContain("Lancet");
    expect(res.reviewed).toMatchObject({ agrees: false });
    // The first reader's note is kept, struck, not erased.
    expect(res.name).toBe("SHAHED-136");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "image_resemblance_withdrawn",
      targetId: hex("a"),
      targetCollection: "media",
    });
    expect(events[0]!.reason).toContain("nothing was applied to the catalogue");
    expect(JSON.stringify(events[0]!.before)).toContain("openai");
    expect(JSON.stringify(events[0]!.after)).toContain("mistral");
  });

  it("withdraws when the second reader names nothing", async () => {
    records.set(hex("a"), asset("a", reading("shahed-136")));
    vision.reply = answer(null);
    const r = await runImageReview({ now: NOW });
    expect(r.withdrawn).toBe(1);
    expect(records.get(hex("a"))!.reading!.resembles!.withdrawn!.reason).toContain("none");
    expect(events).toHaveLength(1);
  });

  it("changes nothing on an unparseable reply or a failed call, and tries again next run", async () => {
    records.set(hex("a"), asset("a", reading("shahed-136")));
    vision.reply = () => ({ ok: true, content: "not json at all", provider: "mistral" });
    expect(await runImageReview({ now: NOW })).toMatchObject({ reviewed: 0 });
    vision.reply = () => ({ ok: false, error: "boom", outage: false });
    expect(await runImageReview({ now: NOW })).toMatchObject({ reviewed: 0 });
    expect(records.get(hex("a"))!.reading!.resembles!.reviewed).toBeUndefined();
    expect(events).toEqual([]);
    vision.reply = answer("shahed-136");
    expect(await runImageReview({ now: NOW })).toMatchObject({ reviewed: 1, kept: 1 });
  });

  it("asks a provider other than the reading's, blind: no first answer, no post text", async () => {
    records.set(hex("a"), asset("a", reading("shahed-136")));
    vision.reply = answer("shahed-136");
    await runImageReview({ now: NOW });
    expect(vision.calls).toHaveLength(1);
    const c = vision.calls[0]!;
    expect(c.only).toEqual(["mistral"]);
    expect(c.purpose).toBe("image_review");
    const sent = `${c.system}\n${c.prompt}`;
    expect(sent).not.toContain("FIRST-READER-WHY");
    expect(sent).not.toContain("POST-TEXT-SECRET");
    // The entry the first reader named is on the list among others, in id order.
    const ids = [...c.prompt.matchAll(/- id ([^:]+):/g)].map((m) => m[1]);
    expect(ids).toContain("shahed-136");
    expect(ids.length).toBeGreaterThan(1);
    expect(ids).toEqual([...ids].sort());
    expect(ids).not.toContain("merged");
  });

  it("skips an asset that was already reviewed", async () => {
    records.set(
      hex("a"),
      asset(
        "a",
        reading("shahed-136", {
          resembles: {
            droneId: "shahed-136",
            name: "Shahed-136",
            why: "x",
            reviewed: { at: "t", provider: "mistral", model: "pix", agrees: true },
          },
        }),
      ),
    );
    const r = await runImageReview({ now: NOW });
    expect(r).toMatchObject({ ran: true, reviewed: 0 });
    expect(vision.calls).toEqual([]);
  });

  it("reviews at most the cap a run", async () => {
    for (const c of "abcde") records.set(hex(c), asset(c, reading("shahed-136")));
    vision.reply = answer("shahed-136");
    const r = await runImageReview({ now: NOW, max: 2 });
    expect(r.reviewed).toBe(2);
    expect(vision.calls).toHaveLength(2);
  });

  it("does not overwrite a reading made again while the second reader was looking", async () => {
    records.set(hex("a"), asset("a", reading("shahed-136")));
    vision.reply = () => {
      records.set(hex("a"), asset("a", reading("lancet", { at: "2026-12-11T11:00:00Z" })));
      return answer("shahed-136")();
    };
    const r = await runImageReview({ now: NOW });
    expect(r.reviewed).toBe(0);
    expect(records.get(hex("a"))!.reading!.resembles!.droneId).toBe("lancet");
  });
});

describe("reviewCandidates", () => {
  it("lists the named entry among close ones, sorted by id, without merged entries", () => {
    const drones = [
      drone("z", "Z"),
      drone("a", "A"),
      drone("m", "M", { mergedInto: "a" }),
      drone("q", "Q", { domain: "Sea" }),
    ];
    expect(reviewCandidates(drones, "z").map((c) => c.id)).toEqual(["a", "q", "z"]);
    expect(reviewCandidates(drones, "m")).toEqual([]);
  });
});
