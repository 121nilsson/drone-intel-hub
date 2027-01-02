// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  BASE_EYES,
  BOTH_EYES,
  EXTRA_VECTOR_LENGTH,
  EXTRA_VECTOR_MODEL,
  eyesName,
  isOpenToJunk,
  joinVectors,
  junkLabel,
  junkRecord,
  junkStanding,
  setAsideAsJunk,
} from "@/entities/media/junk-filter";
import { IMAGE_VECTOR_MODEL, isSample } from "@/entities/media/people-filter";
import { placementOf } from "@/entities/media/placement";
import { imagesToRead } from "@/entities/media/reading-work";
import type { ImageReading, JunkScreen, MediaAsset } from "@/entities/media/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { JunkFilterRepo, JunkRow } from "@/shared/contracts/junk-filter-repo";
import type { MediaStore } from "@/shared/contracts/media-store";
import type { ServiceRun } from "@/shared/contracts/picture-history-repo";
import type { FilterVersionWithWeights } from "@/shared/contracts/people-filter-repo";
import { imageFeatures } from "@/shared/infra/media/image-features.server";
import {
  junkFilterReport,
  runJunkFilter,
  takeBackJunkRun,
  takeBackJunkVersion,
} from "@/shared/infra/media/junk-filter.server";
import { screensInForce } from "@/shared/infra/media/people-filter.server";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { nullJunkFilterRepo } from "@/shared/infra/null-repos/junkFilter";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullPictureHistoryRepo } from "@/shared/infra/null-repos/pictureHistory";
import { nullPeopleFilterRepo } from "@/shared/infra/null-repos/peopleFilter";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { junkFilterOutcome } from "@/shared/infra/task-runs.server";

// Each training is a real one, on over a thousand pictures.
vi.setConfig({ testTimeout: 30_000 });

const NOW = Date.parse("2027-01-02T12:00:00Z");
const CLIP = 512;
const id = (n: number) => createHash("sha256").update(`junk ${n}`).digest("hex");

let assets: Map<string, MediaAsset>;
let vectors: Map<string, Map<string, Float32Array>>;
let versions: FilterVersionWithWeights[];
let events: { action: string; targetId: string; after?: { pictures?: string[] } }[];
let ledgerDown: boolean;
let on: boolean;
let clock: number;

const at = () => new Date(clock).toISOString();
/** A picture whose numbers say junk or not in the first place, with some noise of its own. */
const add = (n: number, junk: boolean, more: Partial<MediaAsset> = {}, extra = false) => {
  const a: MediaAsset = {
    id: id(n),
    mime: "image/png",
    bytes: 1,
    width: 64,
    height: 64,
    thumb: true,
    storedAt: new Date(NOW - 1e9 + n * 1000).toISOString(),
    firstDispatchId: "p",
    ...more,
  };
  assets.set(a.id, a);
  const v = new Float32Array(CLIP);
  v[0] = junk ? 1 : -1;
  v[1 + (n % 400)] = 0.5;
  vectors.set(a.id, new Map([[IMAGE_VECTOR_MODEL, v]]));
  if (extra)
    vectors.get(a.id)!.set(EXTRA_VECTOR_MODEL, new Float32Array(EXTRA_VECTOR_LENGTH).fill(1));
  return a.id;
};
const mark = (value: "system" | "hide" | "irrelevant") => ({ mark: { value, at: at() } });
const reading = (kind: ImageReading["kind"], when: string, more: Partial<ImageReading> = {}) => ({
  reading: {
    at: when,
    model: "m",
    promptVersion: "p",
    kind,
    graphic: false,
    text: "",
    regions: [],
    ...more,
  },
});
/** Enough marked pictures to train on, every other one junk. */
const marked = (from = 0, count = 1200) => {
  for (let n = from; n < from + count; n++)
    add(n, n % 2 === 0, mark(n % 2 ? "system" : n % 4 ? "hide" : "irrelevant"));
};

const rowsOf = (eyes: readonly string[], which: (a: MediaAsset) => boolean): JunkRow[] =>
  [...assets.values()].flatMap((a) => {
    const mine = eyes.map((e) => vectors.get(a.id)?.get(e));
    return which(a) && mine.every((v) => v) ? [{ ...a, vectors: mine as Float32Array[] }] : [];
  });
const said = (a: MediaAsset) => junkLabel(a) !== undefined;

const repo: JunkFilterRepo = {
  ...nullJunkFilterRepo,
  said: async (eyes) => rowsOf(eyes, said),
  answers: async (eyes, since) => {
    const all = [...assets.values()].filter(said);
    return {
      all: all.length,
      unseen: all.length - rowsOf(eyes, said).length,
      fresh: all.filter((a) => a.mark && a.mark.at > since).length,
    };
  },
  open: async (eyes, v) =>
    rowsOf(eyes, (a) => !a.removed && isOpenToJunk(a) && a.junk?.version !== v),
  setAnswers: async (rows) => {
    for (const r of rows) assets.set(r.id, { ...assets.get(r.id)!, junk: r.junk });
    return rows.length;
  },
  release: async (run, when) => {
    const mine = [...assets.values()].filter(
      (a) => a.junk?.run === run && a.junk.junk && !a.junk.released,
    );
    for (const a of mine) assets.set(a.id, { ...a, junk: { ...a.junk!, released: when } });
    return mine.length;
  },
  setAside: async () => [...assets.values()].filter((a) => a.junk?.junk),
  versions: async (n) => [...versions].reverse().slice(0, n),
  version: async (n) => versions.find((v) => v.version === n) ?? null,
  acting: async () => versions.find((v) => v.state === "acting") ?? null,
  lastOut: async () =>
    [...versions].reverse().find((v) => v.state === "stopped" || v.state === "taken_back") ?? null,
  addVersion: async (v) => {
    const was = v.state === "acting" ? versions.find((x) => x.state === "acting") : undefined;
    if (was) was.state = "replaced";
    versions.push({
      ...v,
      version: versions.length + 1,
      createdAt: at(),
      stateAt: at(),
      replaces: was?.version ?? null,
    });
    return versions.length;
  },
  forget: async (n) => void (versions = versions.filter((v) => v.version !== n)),
  retire: async (n, state, reason, next) => {
    const v = versions.find((x) => x.version === n && x.state === "acting");
    if (!v) return false;
    // Time passes before whatever the run does next.
    clock += 1000;
    vi.setSystemTime(clock);
    Object.assign(v, { state, reason, stateAt: at() });
    if (next) versions.find((x) => x.version === next)!.state = "acting";
    return true;
  },
};

const acting = () => versions.find((v) => v.state === "acting")?.version;
const aside = async (i: string) => setAsideAsJunk((await screensInForce([assets.get(i)!]))[0]);
const kinds = () => events.map((e) => e.action);
const run = () => runJunkFilter({ now: clock, rest: async () => {} });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock = NOW;
  vi.setSystemTime(clock);
  assets = new Map();
  vectors = new Map();
  versions = [];
  events = [];
  ledgerDown = false;
  on = true;
  setServerServices({
    backend: { capabilities: { sql: true } } as unknown as StorageBackend,
    junkFilter: repo,
    peopleFilter: {
      ...nullPeopleFilterRepo,
      records: async () => [...assets.values()].map((a) => ({ ...a, removed: !!a.removed })),
      withoutVector: async (model, limit) =>
        [...assets.values()].filter((a) => !vectors.get(a.id)?.has(model)).slice(0, limit),
      waiting: async () => ({ open: 0, known: 0, oldestOpen: null }),
      saveVector: async (i, model, v) => void vectors.get(i)!.set(model, v),
    },
    ledger: {
      ...nullLedgerRepo,
      append: async (e: (typeof events)[number]) => {
        if (ledgerDown) return undefined;
        events.push(e);
        return { ...e, id: String(events.length), at: at() };
      },
    } as never,
    syncState: {
      readSlots: async () => [{ lastResult: { on }, lastSync: new Date(NOW) }],
    } as never,
  });
  setMediaStore({
    available: true,
    get: async () => new Uint8Array([1, 2, 3]),
  } as unknown as MediaStore);
});
afterEach(() => {
  setServerServices(null);
  setMediaStore(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("what the junk filter learns from and may judge", () => {
  it("takes an analyst's word only", () => {
    expect(junkLabel(mark("system"))).toBe(false);
    expect(junkLabel(mark("hide"))).toBe(true);
    expect(junkLabel(mark("irrelevant"))).toBe(true);
    expect(junkLabel({ verdicts: { a: { verdict: "fits", at: "" } } })).toBe(false);
    expect(junkLabel({ verdicts: { a: { verdict: "not_this", at: "" } } })).toBeUndefined();
    expect(junkLabel(reading("people", "") as never)).toBeUndefined();
  });

  it("leaves a picture alone that a reader says shows a system, or names one", () => {
    expect(isOpenToJunk({})).toBe(true);
    expect(isOpenToJunk(reading("people", ""))).toBe(true);
    expect(isOpenToJunk(reading("wreckage", ""))).toBe(true);
    for (const kind of [
      "system_photo",
      "component",
      "data_plate",
      "launch_or_flight",
      "render",
    ] as const)
      expect(isOpenToJunk(reading(kind, ""))).toBe(false);
  });

  it("gives each model's numbers the same weight", () => {
    const v = joinVectors([new Float32Array([3, 4]), new Float32Array([0, 200])]);
    expect([...v].map((x) => Number(x.toFixed(3)))).toEqual([0.6, 0.8, 0, 1]);
    expect([...joinVectors([new Float32Array(2)])]).toEqual([0, 0]);
  });
});

describe("media:junk", () => {
  it("does nothing while it is switched off, and what it did before counts for nothing", async () => {
    marked();
    const bus = add(9000, true);
    await run();
    expect(await aside(bus)).toBe(true);
    on = false;
    const before = events.length;
    expect(await run()).toMatchObject({ ran: false });
    expect(events).toHaveLength(before);
    expect(await aside(bus)).toBe(false);
  });

  it("learns from the marks, sets like pictures aside, and says so in the ledger", async () => {
    marked();
    const bus = add(9000, true);
    const drone = add(9001, false);
    const photographed = add(9002, true, reading("system_photo", at()));
    expect(await run()).toMatchObject({ ran: true, adopted: 1, setAside: 1 });
    expect(kinds()).toEqual(["junk_filter_version_adopted", "junk_filter_set_aside"]);
    expect(events[1]!.after!.pictures).toEqual([bus]);
    expect([await aside(bus), await aside(drone), await aside(photographed)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(placementOf(assets.get(bus)!, new Set(["x"]))).toMatchObject({
      setAside: true,
      by: "filter",
    });
    // An analyst's word ends it at once.
    assets.set(bus, { ...assets.get(bus)!, ...mark("system") });
    expect(await aside(bus)).toBe(false);
  });

  it("does not act on too few marks", async () => {
    marked(0, 60);
    const bus = add(9000, true);
    expect(await run()).toMatchObject({ adopted: null, setAside: 0 });
    expect(versions).toHaveLength(0);
    expect(await aside(bus)).toBe(false);
  });

  it("trains again only after enough new marks", async () => {
    marked();
    await run();
    clock += 3600_000;
    vi.setSystemTime(clock);
    marked(2000, 49);
    await run();
    expect(versions).toHaveLength(1);
    marked(3000, 1);
    await run();
    expect(versions).toHaveLength(2);
  });

  it("sets nothing aside without a ledger row", async () => {
    marked();
    await run();
    const bus = add(9000, true);
    ledgerDown = true;
    await expect(run()).rejects.toThrow("no picture was set aside");
    expect(await aside(bus)).toBe(false);
  });

  it("brings a run back for good, also under the next version", async () => {
    marked();
    const bus = add(9000, true);
    await run();
    const set = events.find((e) => e.action === "junk_filter_set_aside")!;
    expect(await takeBackJunkRun(set.targetId)).toMatchObject({ withdrawn: true });
    expect(await aside(bus)).toBe(false);
    clock += 3600_000;
    vi.setSystemTime(clock);
    marked(2000, 60);
    await run();
    expect(versions).toHaveLength(2);
    expect(assets.get(bus)!.junk).toMatchObject({ version: 2, junk: true });
    expect(await aside(bus)).toBe(false);
    expect(await takeBackJunkRun(set.targetId)).toMatchObject({ withdrawn: false });
  });

  it("goes back to the version before, and to none when there is none", async () => {
    marked();
    const bus = add(9000, true);
    await run();
    clock += 3600_000;
    vi.setSystemTime(clock);
    marked(2000, 60);
    await run();
    expect(acting()).toBe(2);
    expect(await takeBackJunkVersion(2)).toMatchObject({ withdrawn: true });
    expect(acting()).toBe(1);
    expect(await aside(bus)).toBe(true);
    expect(await takeBackJunkVersion(1)).toMatchObject({ withdrawn: true });
    expect(acting()).toBeUndefined();
    expect(await aside(bus)).toBe(false);
    expect(await takeBackJunkVersion(1)).toMatchObject({ withdrawn: false });
  });

  it("does not hold a withdrawn version's mistakes against the one that acts again", async () => {
    marked();
    await run();
    clock += 3600_000;
    vi.setSystemTime(clock);
    marked(2000, 60);
    const open = Array.from({ length: 200 }, (_, i) => add(9000 + i, true));
    await run();
    expect(acting()).toBe(2);
    clock += 3600_000;
    vi.setSystemTime(clock);
    for (const i of open) assets.set(i, { ...assets.get(i)!, ...reading("system_photo", at()) });
    await takeBackJunkVersion(2);
    expect((await run()).stopped).toBe(false);
    expect(acting()).toBe(1);
  });

  it("stops a version the reader proves wrong, and brings its pictures back", async () => {
    marked();
    const open = Array.from({ length: 200 }, (_, i) => add(9000 + i, true));
    await run();
    clock += 3600_000;
    vi.setSystemTime(clock);
    for (const i of open) assets.set(i, { ...assets.get(i)!, ...reading("system_photo", at()) });
    const r = await run();
    expect(r.stopped).toBe(true);
    expect(junkFilterOutcome(r).status).toBe("alert");
    expect(kinds()).toContain("junk_filter_version_withdrawn");
    expect(acting()).toBeUndefined();
  });
});

describe("how a version is counted in use", () => {
  const sample = Array.from({ length: 400 }, (_, n) => id(n)).filter(isSample);
  const junk = (when: string): JunkScreen => ({
    version: 1,
    score: 1,
    junk: true,
    at: when,
    run: "r",
  });
  const p = (i: string, more: object) => ({ id: i, junk: junk("2027-01-01"), ...more });

  it("counts the sample read after the answer, and lets an analyst outrank the reader", () => {
    const other = Array.from({ length: 50 }, (_, n) => id(n)).find((i) => !isSample(i))!;
    const late = reading("system_photo", "2027-01-02");
    const r = junkRecord([
      p(sample[0]!, late),
      p(sample[1]!, { ...late, ...mark("irrelevant") }),
      p(sample[2]!, { ...reading("people", "2027-01-02"), ...mark("system") }),
      p(sample[3]!, reading("system_photo", "2026-12-31")),
      p(sample[4]!, {}),
      p(other, late),
      p(sample[5]!, reading("wreckage", "2027-01-02")),
      p(sample[6]!, reading("factory", "2027-01-02")),
    ]);
    expect(r).toEqual({ flagged: 3, wrong: 2 });
  });

  it("says too few to tell under twenty", () => {
    expect(junkStanding({ flagged: 19, wrong: 19 })).toBe("too few to tell");
    expect(junkStanding({ flagged: 40, wrong: 12 })).toBe("over budget");
    expect(junkStanding({ flagged: 60, wrong: 1 })).toBe("within budget");
    // What the reader wrongly calls a system in a filter that is right.
    expect(junkStanding({ flagged: 100, wrong: 17 })).toBe("not decided");
  });
});

it("is read after the others, except the sample its mistakes are counted on", () => {
  const ids = Array.from({ length: 40 }, (_, n) => id(n));
  const sample = ids.find(isSample)!;
  const [plain, other] = ids.filter((i) => !isSample(i));
  const junk: JunkScreen = { version: 1, score: 1, junk: true, at: "", run: "r" };
  const media = [plain!, sample, other!];
  const post = {
    id: "p1",
    status: "processed",
    createdAt: "2027-01-01T00:00:00Z",
    text: "t",
    media: media.map((a) => ({ url: "u", kind: "photo", asset: a, width: 800, height: 600 })),
  } as RawDispatch;
  const records = new Map(media.map((a) => [a, a === other ? {} : { junk }]));
  expect(imagesToRead([post], records, NOW).map((w) => w.asset)).toEqual([sample, other, plain]);
});

it("cannot wear its record off by training new versions", async () => {
  marked();
  let n = 9000;
  let stops = 0;
  for (let step = 0; step < 4 && !stops; step++) {
    // Each step six counted pictures are set aside and turn out to be systems, and 50 marks come in.
    for (let got = 0; got < 6; n++) if (isSample(id(n))) got += add(n, true) ? 1 : 0;
    if ((await run()).stopped) stops++;
    clock += 3600_000;
    vi.setSystemTime(clock);
    for (const a of [...assets.values()])
      if (a.junk?.junk && !a.reading) assets.set(a.id, { ...a, ...reading("system_photo", at()) });
    marked(2000 + step * 100, 50);
  }
  if ((await run()).stopped) stops++;
  expect(versions.length).toBeGreaterThan(3);
  expect(stops).toBe(1);
});

it("dates what it sets aside when it does, so a stop earlier in the run does not hide it", async () => {
  marked();
  const bus = add(9000, true);
  await runJunkFilter({ now: clock - 60_000, rest: async () => {} });
  expect(assets.get(bus)!.junk).toMatchObject({
    at: at(),
    run: `junk:${new Date(clock - 60_000).toISOString()}`,
  });
});

it("sets aside at most 500 a run, the surest first, and the rest in the next", async () => {
  marked();
  for (let n = 0; n < 620; n++) add(9000 + n, true);
  expect(await run()).toMatchObject({ setAside: 500 });
  expect(events.at(-1)!.after!.pictures).toHaveLength(500);
  expect(await run()).toMatchObject({ setAside: 120 });
  expect(await run()).toMatchObject({ setAside: 0 });
});

it("names a picture in the ledger when a withdrawn resemblance makes it one to set aside", async () => {
  marked();
  const like = { droneId: "d", confidence: 1, why: "" } as never;
  const bus = add(9000, true, reading("other", at(), { resembles: like }));
  await run();
  expect(assets.get(bus)!.junk).toBeUndefined();
  assets.set(bus, {
    ...assets.get(bus)!,
    ...reading("other", at(), { resembles: { ...(like as object), withdrawn: {} } as never }),
  });
  await run();
  expect(await aside(bus)).toBe(true);
  expect(events.at(-1)!.after!.pictures).toEqual([bus]);
});

it("an undo also holds for a picture that is marked then and loses its mark", async () => {
  marked();
  const bus = add(9000, true);
  await run();
  assets.set(bus, { ...assets.get(bus)!, ...mark("hide") });
  await takeBackJunkRun(events.at(-1)!.targetId);
  const { mark: _gone, ...bare } = assets.get(bus)!;
  assets.set(bus, bare);
  expect(await aside(bus)).toBe(false);
});

describe("the second image model", () => {
  const answer = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const good = { model: EXTRA_VECTOR_MODEL, features: Array(EXTRA_VECTOR_LENGTH).fill(0.5) };

  it("asks the address in the environment and takes only the right model's numbers", async () => {
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    const ask = answer(good);
    vi.stubGlobal("fetch", ask);
    const got = await imageFeatures(new Uint8Array(1));
    expect(got!.vector).toHaveLength(EXTRA_VECTOR_LENGTH);
    expect(got!.modelMs).toBeNull();
    expect(String((ask.mock.calls as unknown[][])[0]![0])).toBe("http://npu:8092/embed");
    vi.stubGlobal("fetch", answer({ ...good, inference_ms: 19.7 }));
    expect((await imageFeatures(new Uint8Array(1)))!.modelMs).toBe(19.7);
    vi.stubGlobal("fetch", answer({ ...good, inference_ms: "fast" }));
    expect((await imageFeatures(new Uint8Array(1)))!.modelMs).toBeNull();
    vi.stubGlobal("fetch", answer({ ...good, model: "other" }));
    await expect(imageFeatures(new Uint8Array(1))).rejects.toThrow("runs other");
    vi.stubGlobal("fetch", answer({ ...good, features: [1, 2] }));
    await expect(imageFeatures(new Uint8Array(1))).rejects.toThrow("numbers");
    vi.stubGlobal("fetch", answer({}, 400));
    expect(await imageFeatures(new Uint8Array(1))).toBeNull();
    vi.stubGlobal("fetch", answer({}, 503));
    await expect(imageFeatures(new Uint8Array(1))).rejects.toThrow("503");
  });

  it("trains a version through both when the service is there, and keeps it while it is away", async () => {
    marked();
    await run();
    expect(versions[0]!.model).toBe(eyesName(BASE_EYES));
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    vi.stubGlobal("fetch", answer(good));
    expect(await run()).toMatchObject({ seen: 1200, adopted: 2 });
    expect(versions[1]!.model).toBe(eyesName(BOTH_EYES));

    const bus = add(9000, true);
    vi.stubGlobal("fetch", answer({}, 503));
    const r = await run();
    expect(r).toMatchObject({ seen: 0, setAside: 0, cutShort: true });
    expect(r.reason).toContain("503");
    expect(acting()).toBe(2);
    expect(await aside(bus)).toBe(false);
    vi.stubGlobal("fetch", answer(good));
    expect(await run()).toMatchObject({ seen: 1, setAside: 1 });
    expect(await aside(bus)).toBe(true);
  });

  it("passes over one picture the service fails on, and says nothing of pictures when it is down", async () => {
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    add(1, true);
    add(2, true);
    const noted: string[] = [];
    setServerServices({
      ...serverServices(),
      peopleFilter: {
        ...serverServices().peopleFilter,
        noteVectorFailure: async (i) => void noted.push(i),
      },
    });
    let asked = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (!asked++) throw new Error("connection dropped");
        return new Response(JSON.stringify(good));
      }),
    );
    expect(await run()).toMatchObject({ seen: 1 });
    expect(noted).toEqual([id(1)]);
    vi.stubGlobal("fetch", answer({}, 500));
    expect(await run()).toMatchObject({ seen: 0, cutShort: true });
    expect(noted).toHaveLength(1);
  });

  it("keeps what each run took, and nothing of a run that asked about no picture", async () => {
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    const runs: ServiceRun[] = [];
    setServerServices({
      ...serverServices(),
      pictureHistory: { ...nullPictureHistoryRepo, saveServiceRun: async (r) => void runs.push(r) },
    });
    await run();
    expect(runs).toEqual([]);
    add(1, true);
    add(2, true);
    const took = [10, 30];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL) =>
        url.pathname === "/health"
          ? new Response(JSON.stringify({ device: "NPU" }))
          : new Response(JSON.stringify({ ...good, inference_ms: took.shift() })),
      ),
    );
    await run();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      task: "media:junk",
      at: new Date(NOW).toISOString(),
      device: "NPU",
      pictures: 2,
      failed: 0,
      modelMedianMs: 20,
      failure: null,
    });
    expect(runs[0]!.answerMedianMs).toBeGreaterThanOrEqual(0);
    add(3, true);
    vi.stubGlobal("fetch", answer({}, 503));
    clock += 1000;
    await run();
    expect(runs[1]).toMatchObject({ pictures: 0, modelMedianMs: null, device: null });
    expect(runs[1]!.failure).toContain("503");
  });

  it("sets pictures aside also when a run's times cannot be saved", async () => {
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    vi.stubGlobal("fetch", answer(good));
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    setServerServices({
      ...serverServices(),
      pictureHistory: {
        ...nullPictureHistoryRepo,
        saveServiceRun: async () => {
          throw new Error("no such table");
        },
      },
    });
    add(1, true);
    expect(await run()).toMatchObject({ ran: true, seen: 1 });
    expect(said).toHaveBeenCalled();
    said.mockRestore();
  });

  it("does not get around a stop by another set of models", async () => {
    marked();
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    vi.stubGlobal("fetch", answer(good));
    await run();
    await repo.retire(1, "stopped", "mistakes");
    vi.unstubAllEnvs();
    expect(await run()).toMatchObject({ adopted: null });
    expect(versions).toHaveLength(1);
  });

  it("goes back to one model when the address is taken away, though the other found more", async () => {
    marked();
    vi.stubEnv("IMAGE_FEATURES_URL", "http://npu:8092");
    vi.stubGlobal("fetch", answer(good));
    await run();
    expect(versions[0]!.model).toBe(eyesName(BOTH_EYES));
    vi.unstubAllEnvs();
    expect(await run()).toMatchObject({ adopted: 2 });
    expect(versions[1]!.model).toBe(eyesName(BASE_EYES));
    expect(versions[1]!.reason).toContain("could not be compared");
    // The version before needs numbers new pictures do not get: there is nothing to go back to.
    await takeBackJunkVersion(2);
    expect(acting()).toBeUndefined();
  });

  it("reports what it waits for", async () => {
    marked();
    await run();
    expect(await junkFilterReport()).toMatchObject({
      acting: true,
      current: { version: 1 },
      service: null,
      marks: { all: 1200, fresh: 0 },
    });
  });
});
