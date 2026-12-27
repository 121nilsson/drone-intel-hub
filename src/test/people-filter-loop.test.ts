// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IMAGE_VECTOR_MODEL, isSample, isUnsaid } from "@/entities/media/people-filter";
import type { ImageReading, MediaAsset } from "@/entities/media/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { MediaStore } from "@/shared/contracts/media-store";
import type {
  FilterRun,
  FilterVersionWithWeights,
  PeopleFilterRepo,
} from "@/shared/contracts/people-filter-repo";
import { encodePng } from "@/shared/infra/media/image-kit.server";
import { filterMistakes } from "@/shared/infra/media/filter-mistakes.server";
import { imagePage, markImage } from "@/shared/infra/media/image-library.server";
import { ask, setVectorModel, type VectorModel } from "@/shared/infra/media/image-vectors.server";
import {
  answerOpenPictures,
  runPeopleFilter,
  screensInForce,
  takeBackSetAside,
} from "@/shared/infra/media/people-filter.server";
import {
  reinstateVersion,
  runPeopleFilterTraining,
  takeBackVersion,
} from "@/shared/infra/media/people-filter-training.server";
import { setMediaStore } from "@/shared/infra/media/select.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { nullPeopleFilterRepo } from "@/shared/infra/null-repos/peopleFilter";
import { setServerServices } from "@/shared/infra/server-services.server";
import { peopleFilterOutcome } from "@/shared/infra/task-runs.server";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const DIM = 512;
const PNG = encodePng(new Uint8Array(64 * 64 * 4).fill(200), 64, 64);

/** Weights that look at the first number only: over 0 is people. */
const classifier = () => {
  const weights = new Float32Array(DIM);
  weights[0] = 1;
  return { weights, bias: 0, threshold: 0 };
};
const vectorOf = (people: boolean, noise = 0) => {
  const v = new Float32Array(DIM);
  v[0] = people ? 1 : -1;
  v[1] = noise;
  return v;
};

let assets: Map<string, MediaAsset>;
let vectors: Map<string, Float32Array>;
let attempts: Map<string, number>;
let versions: FilterVersionWithWeights[];
let runs: FilterRun[];
let events: { action: string; targetId: string; after?: { pictures?: string[] } }[];
let ledgerDown: boolean;
/** What the fake model says of the next pictures, and what each costs. */
let seen: number;
let peopleIds: Set<string>;
let cost: number;
let modelFails: boolean;
let badIds: Set<string>;
let closed: number;
let lastAsked: string;

const id = (n: number) => createHash("sha256").update(String(n)).digest("hex");
const add = (n: number, more: Partial<MediaAsset> = {}) => {
  const a: MediaAsset = {
    id: id(n),
    mime: "image/png",
    bytes: 1,
    width: 64,
    height: 64,
    thumb: true,
    storedAt: new Date(NOW - 5 * 60_000).toISOString(),
    firstDispatchId: "p",
    ...more,
  };
  assets.set(a.id, a);
  return a.id;
};
const read = (kind: ImageReading["kind"], at: string): ImageReading => ({
  at,
  model: "m",
  promptVersion: "p",
  kind,
  graphic: false,
  text: "",
  regions: [],
});

const isOpen = isUnsaid;
const missing = () =>
  [...assets.values()].filter(
    (a) => !a.removed && !vectors.has(a.id) && (attempts.get(a.id) ?? 0) < 2,
  );
const withVector = (which: (a: MediaAsset) => boolean) =>
  [...assets.values()].flatMap((a) =>
    which(a) && vectors.has(a.id) ? [{ ...a, vector: vectors.get(a.id)! }] : [],
  );

const replaceActing = () => {
  const was = versions.find((v) => v.state === "acting");
  if (was) was.state = "replaced";
  return was?.version ?? null;
};

const repo: PeopleFilterRepo = {
  ...nullPeopleFilterRepo,
  withoutVector: async (_m, limit) => missing().slice(0, limit),
  waiting: async () => {
    const open = missing().filter(isOpen);
    return {
      open: open.length,
      known: missing().length - open.length,
      oldestOpen: open.map((a) => a.storedAt).sort()[0] ?? null,
    };
  },
  saveVector: async (i, _m, v) => void vectors.set(i, v),
  noteVectorFailure: async (i) => void attempts.set(i, (attempts.get(i) ?? 0) + 1),
  known: async () => withVector((a) => !isOpen(a)),
  answers: async () => withVector((a) => !isOpen(a)),
  open: async (_m, v) => withVector((a) => !a.removed && isOpen(a) && a.screen?.version !== v),
  setScreens: async (rows) => {
    for (const r of rows) assets.set(r.id, { ...assets.get(r.id)!, screen: r.screen });
    return rows.length;
  },
  release: async (run, at) => {
    const mine = [...assets.values()].filter(
      (a) => isOpen(a) && a.screen?.run === run && a.screen.people && !a.screen.released,
    );
    for (const a of mine) assets.set(a.id, { ...a, screen: { ...a.screen!, released: at } });
    return mine.length;
  },
  answeredFor: async (v) =>
    [...assets.values()].filter((a) => a.reading && a.screen?.version === v),
  versions: async (n) => [...versions].reverse().slice(0, n),
  version: async (n) => versions.find((v) => v.version === n) ?? null,
  acting: async () => versions.find((v) => v.state === "acting") ?? null,
  addVersion: async (v) => {
    const was = v.state === "acting" ? replaceActing() : null;
    const at = new Date(NOW).toISOString();
    versions.push({
      ...v,
      version: versions.length + 1,
      createdAt: at,
      stateAt: at,
      replaces: was,
    });
    return versions.length;
  },
  lastOut: async () =>
    [...versions].reverse().find((v) => v.state === "stopped" || v.state === "taken_back") ?? null,
  forget: async (n) => void (versions = versions.filter((v) => v.version !== n)),
  reinstate: async (n, reason) => {
    const v = versions.find((x) => x.version === n && !["acting", "refused"].includes(x.state));
    if (!v) return false;
    Object.assign(v, { replaces: replaceActing(), state: "acting", reason });
    return true;
  },
  retire: async (n, state, reason, next) => {
    const v = versions.find((x) => x.version === n && x.state === "acting");
    if (!v) return false;
    Object.assign(v, { state, reason });
    if (next) versions.find((x) => x.version === next)!.state = "acting";
    return true;
  },
  saveRun: async (r) => void runs.push(r),
  setMark: async (ids, mark) => {
    for (const i of ids) {
      const { mark: _old, ...a } = assets.get(i)!;
      assets.set(i, mark ? { ...a, mark } : a);
    }
  },
  records: async () => [...assets.values()].map((a) => ({ ...a, removed: !!a.removed })),
};

const model = async (): Promise<VectorModel> => {
  let cpuMs = 100;
  return {
    loadMs: 100,
    vectorOf: async (rgb) => {
      seen++;
      cpuMs += cost;
      if (modelFails) throw new Error("bad session");
      // The plain square the loop tries the model on after a failure is one grey throughout.
      if (badIds.has(lastAsked) && !rgb.every((v) => v === 128)) throw new Error("bad picture");
      return { vector: vectorOf(peopleIds.has(lastAsked)), ms: cost };
    },
    usage: () => ({ cpuMs, memory: 4e8 }),
    alive: () => true,
    close: () => void closed++,
  };
};
const store: MediaStore = {
  available: true,
  put: async () => {},
  get: async (i) => ((lastAsked = i), PNG),
  remove: async () => {},
  list: async () => [],
};

beforeEach(() => {
  assets = new Map();
  vectors = new Map();
  attempts = new Map();
  versions = [];
  runs = [];
  events = [];
  ledgerDown = false;
  seen = 0;
  peopleIds = new Set();
  cost = 1;
  modelFails = false;
  badIds = new Set();
  closed = 0;
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => ({}) as never,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    peopleFilter: repo,
    media: {
      ...nullMediaRepo,
      get: async (i) => assets.get(i) ?? null,
      getMany: async (ids) => ids.flatMap((i) => assets.get(i) ?? []),
      library: async (q, size, acting, mistakes) => {
        const none = await nullMediaRepo.library(q, size, acting);
        const ids = q.view === "missed" || q.view === "wrong" ? (mistakes?.[q.view] ?? []) : [];
        const counts = {
          ...none.counts,
          missed: mistakes?.missed.length ?? 0,
          wrong: mistakes?.wrong.length ?? 0,
        };
        const images = ids.map((i) => ({ asset: assets.get(i)!, post: null, droneIds: [] }));
        return { images, total: ids.length, counts };
      },
    },
    ledger: {
      ...nullLedgerRepo,
      append: async (e) => {
        if (ledgerDown) throw new Error("down");
        events.push(e as never);
        return `e${events.length}`;
      },
    },
  });
  setMediaStore(store);
  setVectorModel(model);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setVectorModel(null);
  setMediaStore(null);
  setServerServices(null);
});

/** The version under test, acting since before everything else. */
const acting = (more: Partial<FilterVersionWithWeights> = {}) => {
  const heldOut = { people: 100, caught: 80, others: 400, wrong: 3, hardware: 9, hardwareWrong: 0 };
  versions.push({
    version: versions.length + 1,
    createdAt: "2026-12-20T00:00:00.000Z",
    stateAt: "2026-12-20T00:00:00.000Z",
    model: IMAGE_VECTOR_MODEL,
    learned: { people: 1, others: 1, byAnalyst: 0 },
    heldOut,
    state: "acting",
    replaces: null,
    reason: "",
    classifier: classifier(),
    ...more,
  });
};
const noRest = async () => {};
const go = (more: Parameters<typeof runPeopleFilter>[0] = {}) =>
  runPeopleFilter({ now: NOW, rest: noRest, budgetMs: 2_000, ...more });

describe("media:people", () => {
  it("does nothing while its switch is off, and what was set aside is back", async () => {
    acting();
    const a = add(1, {
      screen: { version: 1, score: 1, people: true, at: "", run: "people:x" },
    });
    vi.stubEnv("PEOPLE_FILTER", "off");
    expect((await go()).ran).toBe(false);
    expect(seen + events.length + runs.length).toBe(0);
    expect((await screensInForce([assets.get(a)!]))[0]).not.toHaveProperty("screen");
  });

  it("sets aside the pictures of people under one ledger row that names them", async () => {
    acting();
    for (let i = 1; i <= 10; i++) add(i);
    peopleIds = new Set([id(2), id(7)]);
    const r = await go();
    expect(r).toMatchObject({ ran: true, pictures: 10, setAside: 2, waiting: 0 });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "people_filter_set_aside",
      targetId: "people:2026-12-26T12:00:00.000Z",
      after: { pictures: [id(2), id(7)] },
    });
    expect(assets.get(id(2))!.screen).toMatchObject({ people: true, version: 1 });
    expect(assets.get(id(3))!.screen).toMatchObject({ people: false });
    expect(runs[0]).toMatchObject({ pictures: 10, setAside: 2, cpuPercent: 25 });
    expect(closed).toBe(1);
    // The next run finds nothing new and does not start the model.
    expect((await go({ now: NOW + 60_000 })).pictures).toBe(0);
    expect([closed, events.length]).toEqual([1, 1]);
  });

  it("begins with the version the app comes with, recorded with an undo", async () => {
    add(1);
    await go();
    expect(versions).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "people_filter_version_adopted" });
  });

  it("sets nothing aside when the ledger does not take the row", async () => {
    acting();
    peopleIds = new Set([id(1)]);
    for (let i = 1; i <= 8; i++) add(i);
    ledgerDown = true;
    await expect(go()).rejects.toThrow(/ledger/);
    expect([...assets.values()].some((a) => a.screen)).toBe(false);
  });

  it("does not start the model for a few pictures until one is an hour old", async () => {
    acting();
    add(1);
    expect((await go()).pictures).toBe(0);
    expect(closed).toBe(0);
    expect((await go({ now: NOW + 61 * 60_000 })).pictures).toBe(1);
  });

  it("rests so that it uses its share of a core and no more", async () => {
    vi.stubEnv("PEOPLE_FILTER_CPU_PERCENT", "20");
    acting();
    for (let i = 1; i <= 8; i++) add(i);
    cost = 200;
    let rested = 0;
    await go({ rest: async (ms) => void (rested += ms), budgetMs: 60_000 });
    // 100 ms to start and 8 x 200 ms of work at a fifth of a core is 8.5 s on the clock. The fake
    // rest takes no time, so each picture asks again for everything still owed.
    expect(rested).toBeGreaterThan(8_000);
    expect(runs[0]!.cpuMs).toBeGreaterThanOrEqual(1_700);
  });

  it("stops when its time is up and says how many wait", async () => {
    acting();
    for (let i = 1; i <= 40; i++) add(i);
    cost = 50;
    const r = await go({ budgetMs: 120, rest: (ms) => new Promise((d) => setTimeout(d, ms)) });
    expect(r.pictures).toBeLessThan(5);
    expect(r.waiting).toBe(40 - r.pictures);
  });

  it("ends the run on a broken model and blames no picture", async () => {
    acting();
    for (let i = 1; i <= 20; i++) add(i);
    modelFails = true;
    const r = await go();
    // The first picture, then the plain square.
    expect(seen).toBe(2);
    expect(r).toMatchObject({ cutShort: true, failed: 0 });
    expect(attempts.size).toBe(0);
    expect(peopleFilterOutcome(r).status).toBe("alert");
    expect(closed).toBe(1);
  });

  it("leaves a picture the model fails on alone, and goes on with the rest", async () => {
    acting();
    for (let i = 1; i <= 10; i++) add(i);
    badIds = new Set([id(3)]);
    expect(await go()).toMatchObject({ pictures: 9, failed: 1 });
    expect([...attempts]).toEqual([[id(3), 1]]);
  });

  it("the undo brings a run's pictures back for good", async () => {
    acting();
    for (let i = 1; i <= 8; i++) add(i);
    peopleIds = new Set([id(1), id(2)]);
    await go();
    const run = events[0]!.targetId;
    expect(await takeBackSetAside(run)).toMatchObject({ withdrawn: true });
    expect(await takeBackSetAside(run)).toMatchObject({ withdrawn: false });
    // A later version that also calls them people leaves them where they are.
    versions[0]!.state = "replaced";
    acting();
    await go({ now: NOW + 60_000 });
    expect(assets.get(id(1))!.screen).toMatchObject({ version: 2, people: true });
    expect(assets.get(id(1))!.screen!.released).toBeTruthy();
    expect(events.filter((e) => e.action === "people_filter_set_aside")).toHaveLength(1);
  });

  it("stops the version when the reader proves it wrong too often", async () => {
    acting();
    const sample = Array.from({ length: 400 }, (_, i) => i + 1000).filter((n) => isSample(id(n)));
    for (const [i, n] of sample.slice(0, 20).entries())
      add(n, {
        screen: { version: 1, score: 1, people: true, at: "2026-12-21T00:00:00Z", run: "people:x" },
        reading: read(i < 8 ? "system_photo" : "people", "2026-12-22T00:00:00Z"),
      });
    const waiting = add(99, {
      screen: { version: 1, score: 1, people: true, at: "2026-12-21T00:00:00Z", run: "people:x" },
    });
    vectors.set(waiting, vectorOf(true));
    const r = await go();
    expect(r.stopped).toBe(true);
    expect(peopleFilterOutcome(r).status).toBe("alert");
    expect(versions[0]!.state).toBe("stopped");
    expect(events.at(-1)!.action).toBe("people_filter_version_withdrawn");
    expect((await screensInForce([assets.get(waiting)!]))[0]).not.toHaveProperty("screen");
  });
});

describe("the model's process", () => {
  it("never gives a late answer to the next picture, and is ended for being late", async () => {
    const child = Object.assign(new EventEmitter(), { kill: vi.fn(), send: vi.fn() });
    const as = child as unknown as Parameters<typeof ask>[0];
    await expect(ask(as, { picture: 1 }, 10)).rejects.toThrow(/no answer/);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    const second = ask(as, { picture: 2 }, 1_000);
    const [first, next] = child.send.mock.calls.map((c) => (c[0] as { id: number }).id);
    child.emit("message", { id: first, ok: true, ms: 1 });
    child.emit("message", { id: next, ok: true, ms: 2 });
    expect(await second).toMatchObject({ id: next, ms: 2 });
  });
});

describe("a thumb on the picture itself", () => {
  it("goes to every copy of the photograph, and back", async () => {
    const phash = "5a3c5a3c5a3c5a3c";
    add(1, { phash, reading: read("people", "2026-12-25T00:00:00Z") });
    add(2, { phash, reading: read("people", "2026-12-25T00:00:00Z") });
    add(3, { phash: "a5c3a5c3a5c3a5c3" });
    const r = await markImage(id(1), "hide");
    expect(r).toMatchObject({ ok: true, ids: [id(1), id(2)] });
    expect(assets.get(id(2))!.mark?.value).toBe("hide");
    expect(assets.get(id(3))!.mark).toBeUndefined();
    expect(events[0]).toMatchObject({ action: "image_mark_set", after: { mark: "hide" } });
    expect(await markImage(id(1), "irrelevant")).toMatchObject({ ok: true, ids: [id(1), id(2)] });
    expect(events.at(-1)).toMatchObject({
      before: { mark: "hide" },
      after: { mark: "irrelevant" },
    });
    await markImage(id(1), null);
    expect(assets.get(id(2))!.mark).toBeUndefined();
    expect((await markImage("nope", "hide")).ok).toBe(false);
  });
});

describe("the pictures the acting version is wrong about", () => {
  const known = (n: number, kind: ImageReading["kind"], score: number) => {
    const a = add(n, { reading: read(kind, "2026-12-25T00:00:00Z") });
    vectors.set(a, vectorOf(true).fill(score, 0, 1));
    return a;
  };

  it("lists them by the version in use, the most clearly wrong first", async () => {
    acting();
    const near = known(9001, "people", -0.2);
    const far = known(9002, "people", -3);
    const taken = known(9003, "system_photo", 1);
    known(9004, "people", 2);
    known(9005, "map", -1);
    // What an earlier version said of it is not what is asked.
    assets.set(taken, {
      ...assets.get(taken)!,
      screen: { version: 99, score: -1, people: false, at: "", run: "people:x" },
    });
    const { mistakes, said } = await filterMistakes(versions[0]!);
    expect(mistakes).toEqual({ missed: [far, near], wrong: [taken] });
    for (const a of [near, far, taken]) expect(said.get(a)!.control).toBe(false);
  });

  it("tags the control pictures on the page, and lists none while the switch is off", async () => {
    acting();
    const isControl = (n: number) => parseInt(id(n).slice(0, 8), 16) % 5 === 0;
    const numbers = Array.from({ length: 60 }, (_, i) => 9200 + i);
    const control = known(numbers.find(isControl)!, "people", -2);
    const taught = known(
      numbers.find((n) => !isControl(n))!,
      "people",
      -1,
    );
    const page = await imagePage({ view: "missed", offset: 0 });
    expect(page.filterVersion).toBe(1);
    expect(page.images.map((i) => [i.asset.id, i.filter])).toEqual([
      [control, { people: false, control: true }],
      [taught, { people: false, control: false }],
    ]);
    vi.stubEnv("PEOPLE_FILTER", "off");
    const off = await imagePage({ view: "missed", offset: 0 });
    expect(off).toMatchObject({ filterVersion: null, images: [], counts: { missed: 0 } });
  });

  it("judges once for pages opened together, and only its own views wait for it", async () => {
    acting();
    known(9301, "people", -1);
    const read = vi.spyOn(repo, "known");
    const both = [imagePage({ view: "all", offset: 0 }), imagePage({ view: "missed", offset: 0 })];
    await Promise.all(both);
    expect(read).toHaveBeenCalledTimes(1);
    known(9302, "people", -1);
    expect((await imagePage({ view: "all", offset: 0 })).counts.missed).toBe(1);
    expect((await imagePage({ view: "missed", offset: 0 })).counts.missed).toBe(2);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRestore();
  });

  it("follows a mark at once, a new answer and a new version", async () => {
    acting();
    const a = known(9101, "people", -1);
    expect((await filterMistakes(versions[0]!)).mistakes.missed).toEqual([a]);
    await repo.setMark([a], { value: "system", at: "2026-12-26T00:00:00Z" });
    expect((await filterMistakes(versions[0]!)).mistakes.missed).toEqual([]);
    const b = known(9102, "people", -1);
    expect((await filterMistakes(versions[0]!)).mistakes.missed).toEqual([b]);
    acting({ classifier: { ...classifier(), threshold: -2 } });
    expect((await filterMistakes(versions[1]!)).mistakes).toEqual({ missed: [], wrong: [a] });
  });
});

describe("media:people-train", () => {
  /** `n` answered pictures, one in four of people, read after the acting version was made. */
  const answered = (n: number, wrongly = 0) => {
    for (let i = 1; i <= n; i++) {
      const people = i % 4 === 0;
      const a = add(i, {
        storedAt: new Date(NOW - i * 1000).toISOString(),
        reading: read(people ? "people" : "system_photo", "2026-12-25T00:00:00Z"),
      });
      const looks = i <= wrongly ? !people : people;
      vectors.set(a, vectorOf(looks, ((i * 37) % 100) / 200));
    }
  };

  it("waits for enough new answers", async () => {
    acting();
    answered(20);
    expect(await runPeopleFilterTraining({ rest: noRest })).toMatchObject({ ran: false });
  });

  it("takes a version into use that is as good, and the owner can go back", async () => {
    acting();
    answered(800);
    const r = await runPeopleFilterTraining({ rest: noRest });
    expect(r).toMatchObject({ ran: true, adopted: true });
    expect(versions.map((v) => v.state)).toEqual(["replaced", "acting"]);
    expect(events[0]).toMatchObject({
      action: "people_filter_version_adopted",
      targetId: "people-filter:2",
    });
    expect(await takeBackVersion(2)).toMatchObject({ withdrawn: true });
    expect(versions.map((v) => v.state)).toEqual(["acting", "taken_back"]);
    expect(await takeBackVersion(2)).toMatchObject({ withdrawn: false });
  });

  it("keeps the ledger's undo working for what was set aside before going back", async () => {
    acting();
    for (let i = 1; i <= 10; i++) add(i);
    peopleIds = new Set([id(2), id(7)]);
    await go();
    const row = events.find((e) => e.action === "people_filter_set_aside")!;
    acting();
    await answerOpenPictures(versions[1]!, "people:second", "2026-12-25T01:00:00Z");
    expect(await takeBackVersion(2)).toMatchObject({ withdrawn: true });
    expect(await takeBackSetAside(row.targetId)).toMatchObject({ withdrawn: true });
  });

  it("goes back to the version it replaced and to no other", async () => {
    acting({ state: "replaced" });
    acting({ state: "stopped" });
    acting();
    expect(await takeBackVersion(3)).toMatchObject({ withdrawn: true });
    expect(versions.map((v) => v.state)).toEqual(["replaced", "stopped", "taken_back"]);
    expect(await reinstateVersion(2)).toMatchObject({ withdrawn: true });
    expect(versions.map((v) => v.state)).toEqual(["replaced", "acting", "taken_back"]);
    expect(events.at(-1)).toMatchObject({
      action: "people_filter_version_adopted",
      targetId: "people-filter:2",
    });
    expect(await reinstateVersion(2)).toMatchObject({ withdrawn: false });
  });

  it("does not use one that is worse than the version acting", async () => {
    acting();
    answered(800);
    // The numbers it learns from are turned round; the held-out ones are not, so it learns nonsense.
    const { splitPictures } = await import("@/entities/media/people-filter");
    const all = withVector(() => true).map((a) => ({
      id: a.id,
      storedAt: a.storedAt,
      people: a.reading!.kind === "people",
      hardware: true,
      byAnalyst: false,
      vector: a.vector,
    }));
    for (const p of (await splitPictures(all, all, noRest)).train)
      vectors.set(p.id, vectorOf(!p.people, 0.1));
    const r = await runPeopleFilterTraining({ rest: noRest });
    expect(r).toMatchObject({ ran: true, adopted: false });
    expect(versions.map((v) => v.state)).toEqual(["acting", "refused"]);
    expect(events).toHaveLength(0);
  });

  it("does nothing while the switch is off", async () => {
    vi.stubEnv("PEOPLE_FILTER", "off");
    acting();
    answered(800);
    expect((await runPeopleFilterTraining({ rest: noRest })).ran).toBe(false);
    expect(versions).toHaveLength(1);
  });
});

it("one set-aside picture in five is read at its ordinary place", () => {
  const n = Array.from({ length: 2000 }, (_, i) => id(i)).filter(isSample).length;
  expect(n / 2000).toBeGreaterThan(0.15);
  expect(n / 2000).toBeLessThan(0.25);
});
