import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { groupRecord, type PicturePost } from "@/entities/media/gallery";
import { BASE_EYES, BOTH_EYES, eyesName } from "@/entities/media/junk-filter";
import {
  isOtherKind,
  kindRecord,
  kindShares,
  kindsOf,
  kindStanding,
  PICTURE_KINDS,
  taughtBy,
} from "@/entities/media/kind-check";
import { isSample } from "@/entities/media/people-filter";
import { placementOf } from "@/entities/media/placement";
import { imagesToRead } from "@/entities/media/reading-work";
import type {
  ImageReading,
  KindCheck,
  MediaAsset,
  NotOnPage,
  PictureKind,
} from "@/entities/media/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { KindCheckRepo } from "@/shared/contracts/kind-check-repo";
import type { FilterVersionWithWeights } from "@/shared/contracts/people-filter-repo";
import {
  kindCheckReport,
  MAX_PER_RUN,
  runKindCheck,
  takeBackKindRun,
  takeBackKindVersion,
} from "@/shared/infra/media/kind-check.server";
import { screensInForce } from "@/shared/infra/media/people-filter.server";
import { nullKindCheckRepo } from "@/shared/infra/null-repos/kindCheck";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullMediaRepo } from "@/shared/infra/null-repos/media";
import { nullPeopleFilterRepo } from "@/shared/infra/null-repos/peopleFilter";
import { setServerServices } from "@/shared/infra/server-services.server";

// Each training is a real one.
vi.setConfig({ testTimeout: 30_000 });

const NOW = Date.parse("2027-01-02T12:00:00Z");
const LATER = "2027-02-01T00:00:00.000Z";
const id = (n: number) => createHash("sha256").update(`kind ${n}`).digest("hex");

const entry = (name: string, more: Partial<Drone>) => ({ id: name, name, ...more }) as Drone;
const CATALOGUE = [
  entry("lancet", { domain: "Air", scope: "unmanned" }),
  entry("f-16", { domain: "Air", scope: "other" }),
  entry("t-90", { domain: "Land", scope: "other" }),
  entry("frigate", { domain: "Sea", scope: "other" }),
  entry("unsorted", { domain: "Air" }),
  entry("lancet-3", { domain: "Air", mergedInto: "lancet" }),
];
const OF: Record<Exclude<PictureKind, "none">, string> = {
  drone: "lancet",
  aircraft: "f-16",
  ground: "t-90",
  vessel: "frigate",
};

let assets: Map<string, MediaAsset>;
let posts: PicturePost[];
let vectors: Map<string, Float32Array>;
let versions: FilterVersionWithWeights[];
let events: { action: string; targetId: string; reason?: string }[];
let on: boolean;
let ledgerDown: boolean;
let clock: number;
let next: number;
const at = () => new Date(clock).toISOString();

const reading = (kind: ImageReading["kind"], names?: string, when = at()): ImageReading => ({
  at: when,
  model: "m",
  promptVersion: "p",
  kind,
  graphic: false,
  text: "",
  regions: [],
  ...(names ? { resembles: { droneId: names, name: names, why: "" } } : {}),
});

/** A picture that shows this kind, in a post filed under these entries. */
function add(kind: PictureKind, filed: string[], more: Partial<MediaAsset> = {}): string {
  const n = next++;
  const a: MediaAsset = {
    id: id(n),
    mime: "image/png",
    bytes: 1,
    width: 640,
    height: 480,
    thumb: true,
    storedAt: new Date(NOW - 1e9 + n * 1000).toISOString(),
    firstDispatchId: `p${n}`,
    ...more,
  };
  assets.set(a.id, a);
  const v = new Float32Array(32);
  v[PICTURE_KINDS.indexOf(kind)] = 1;
  v[8 + (n % 24)] = 0.4;
  vectors.set(a.id, v);
  posts.push({
    id: `p${n}`,
    sourceName: "s",
    url: "",
    text: "News of the day",
    createdAt: a.storedAt,
    droneIds: filed,
    media: [{ url: "", kind: "photo", asset: a.id, width: 640, height: 480 }],
  });
  return a.id;
}
const change = (i: string, more: Partial<MediaAsset>) => {
  const a = { ...assets.get(i)!, ...more };
  assets.set(i, a);
  return a;
};

/** What the app knows before the check starts: named pictures, empty ones and analysts' thumbs. */
function known() {
  for (const [kind, name] of Object.entries(OF) as [PictureKind, string][])
    for (let n = 0; n < 160; n++) add(kind, [name], { reading: reading("system_photo", name) });
  for (let n = 0; n < 300; n++) add("none", ["lancet"], { reading: reading("other") });
  const thumb = (verdict: "fits" | "not_this") => ({
    verdicts: { lancet: { verdict, at: at() } },
  });
  for (let n = 0; n < 40; n++) add("ground", ["lancet"], thumb("not_this"));
  for (let n = 0; n < 20; n++) add("drone", ["lancet"], thumb("fits"));
}

const acting = () => versions.find((v) => v.state === "acting");
const repo: KindCheckRepo = {
  ...nullKindCheckRepo,
  versions: async (n) => [...versions].reverse().slice(0, n),
  version: async (n) => versions.find((v) => v.version === n) ?? null,
  acting: async () => acting() ?? null,
  lastOut: async () =>
    [...versions].reverse().find((v) => v.state === "stopped" || v.state === "taken_back") ?? null,
  addVersion: async (v) => {
    const was = v.state === "acting" ? acting() : undefined;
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
  retire: async (n, state, reason, back) => {
    const v = versions.find((x) => x.version === n && x.state === "acting");
    if (!v) return false;
    clock += 1000;
    vi.setSystemTime(clock);
    Object.assign(v, { state, reason, stateAt: at() });
    if (back) versions.find((x) => x.version === back)!.state = "acting";
    return true;
  },
  vectors: async (ids) =>
    new Map(ids.flatMap((i) => (vectors.has(i) ? [[i, [vectors.get(i)!]] as const] : []))),
  setAnswers: async (rows) => {
    for (const r of rows) {
      expect(assets.get(r.id)!.kindCheck).toEqual(r.before);
      change(r.id, { kindCheck: r.kindCheck });
    }
    return rows.length;
  },
  release: async (run, when) => {
    let n = 0;
    for (const a of [...assets.values()]) {
      const hit = Object.entries(a.kindCheck?.not ?? {}).filter(
        ([, s]) => s.run === run && !s.released,
      );
      if (!hit.length) continue;
      n++;
      const back = Object.fromEntries(hit.map(([e, s]) => [e, { ...s, released: when }]));
      change(a.id, { kindCheck: { ...a.kindCheck!, not: { ...a.kindCheck!.not, ...back } } });
    }
    return n;
  },
  setAside: async () =>
    [...assets.values()].filter((a) => Object.keys(a.kindCheck?.not ?? {}).length),
};

const run = () => runKindCheck({ rest: async () => {} });
const why = async (i: string, page: string[]) => {
  const p = placementOf((await screensInForce([assets.get(i)!]))[0], new Set(page), {
    others: new Set(),
    only: true,
    headline: true,
  });
  return p.setAside ? p.why : undefined;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock = NOW;
  vi.setSystemTime(clock);
  assets = new Map();
  posts = [];
  vectors = new Map();
  versions = [];
  events = [];
  on = true;
  ledgerDown = false;
  next = 0;
  setServerServices({
    backend: {
      capabilities: { sql: true },
      documents: async () => ({ load: async () => CATALOGUE.map((doc) => ({ doc })) }),
    } as unknown as StorageBackend,
    kindCheck: repo,
    media: {
      ...nullMediaRepo,
      postsWithPictures: async () => posts,
      getMany: async (ids) => ids.flatMap((i) => assets.get(i) ?? []),
    },
    peopleFilter: {
      ...nullPeopleFilterRepo,
      records: async () => [...assets.values()].map((a) => ({ ...a, removed: !!a.removed })),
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
});
afterEach(() => {
  setServerServices(null);
  vi.useRealTimers();
});

describe("what a picture of an entry may show", () => {
  it("is a drone for an unmanned aircraft, and wider where the catalogue is not sure", () => {
    expect(kindsOf({ domain: "Air", scope: "unmanned" })).toEqual(["drone"]);
    expect(kindsOf({ domain: "Air" })).toContain("drone");
    expect(kindsOf({ domain: "Air", scope: "other" })).toContain("ground");
    expect(kindsOf({ domain: "Air", scope: "counter_uas" })).toContain("drone");
    expect(kindsOf({ domain: "Multi" } as never)).toHaveLength(4);
  });

  it("is taught by a reader only where the post is filed under the entry it names", () => {
    const lancet = CATALOGUE[0]!;
    const filed = new Map([["lancet", lancet]]);
    const r = reading("system_photo", "lancet");
    expect(taughtBy({ filed, reading: r, named: "lancet" })).toBe("drone");
    expect(taughtBy({ filed: new Map(), reading: r, named: "lancet" })).toBeUndefined();
    expect(taughtBy({ filed, reading: reading("people") })).toBe("none");
    expect(taughtBy({ filed, reading: reading("system_photo") })).toBeUndefined();
    expect(taughtBy({ filed, mark: { value: "irrelevant", at: "" } })).toBe("none");
    // A system can be not relevant.
    const irrelevant = { value: "irrelevant" as const, at: "" };
    expect(taughtBy({ filed, mark: irrelevant, reading: reading("render") })).toBeUndefined();
    // An analyst's thumb is what a version is graded on.
    const verdicts = { lancet: { verdict: "not_this" as const, at: "" } };
    expect(taughtBy({ filed, reading: reading("people"), verdicts })).toBeUndefined();
  });

  it("is not denied by a part or a wreck that looks like no system", () => {
    const shares = [0.97, 0.01, 0.01, 0.01, 0];
    const drone = { domain: "Air", scope: "unmanned" } as const;
    expect(isOtherKind(shares, drone, 0.05)).toBe(true);
    expect(isOtherKind(shares, drone, 0.05, "wreckage")).toBe(false);
    expect(isOtherKind([0, 0.01, 0, 0.99, 0], drone, 0.05, "wreckage")).toBe(true);
  });
});

describe("the loop", () => {
  it("does nothing while it is off", async () => {
    on = false;
    known();
    expect((await run()).ran).toBe(false);
    expect(versions).toHaveLength(0);
  });

  it("learns the kinds, and takes the tank, the ship and the minister off the drone's page only", async () => {
    known();
    const tank = add("ground", ["lancet", "t-90"]);
    const ship = add("vessel", ["lancet", "frigate"]);
    const minister = add("none", ["lancet"]);
    const drone = add("drone", ["lancet-3"]);
    const r = await run();
    expect(r.adopted).toBe(1);
    expect(acting()!.heldOut.wrong).toBe(0);
    expect(acting()!.heldOut.people).toBe(40);
    expect(acting()!.model).toBe(eyesName(BASE_EYES));
    expect(await why(tank, ["lancet"])).toMatch(/of a ground system, another kind/);
    expect(await why(tank, ["t-90"])).toBeUndefined();
    expect(await why(ship, ["lancet"])).toMatch(/of a vessel/);
    expect(await why(ship, ["frigate"])).toBeUndefined();
    expect(await why(minister, ["lancet"])).toMatch(/without a system/);
    expect(await why(drone, ["lancet", "lancet-3"])).toBeUndefined();
    expect(events.map((e) => e.action)).toEqual([
      "picture_kind_version_adopted",
      "picture_kind_set_aside",
    ]);

    // Nothing new: nothing written, no second row.
    const before = assets.get(tank)!.kindCheck;
    expect((await run()).setAside).toBe(0);
    expect(assets.get(tank)!.kindCheck).toBe(before);
    expect(events).toHaveLength(2);
    expect((await kindCheckReport()).setAside.systems).toBe(1);

    // Off is off at once.
    on = false;
    expect(await why(tank, ["lancet"])).toBeUndefined();
  });

  it("gives way at once to a thumb, a mark and a reader that names the system", async () => {
    known();
    const [a, b, c] = [1, 2, 3].map(() => add("ground", ["lancet"]));
    await run();
    expect(await why(a!, ["lancet"])).toBeTruthy();
    change(a!, { verdicts: { lancet: { verdict: "fits", at: LATER } } });
    change(b!, { mark: { value: "system", at: LATER } });
    change(c!, { reading: reading("system_photo", "lancet", LATER) });
    for (const i of [a!, b!, c!]) expect(await why(i, ["lancet"])).toBeUndefined();
    // And the answer it had stays, to be counted.
    await run();
    expect(assets.get(a!)!.kindCheck!.not["lancet"]).toBeDefined();
  });

  it("follows the catalogue when an entry turns out to be of another kind", async () => {
    known();
    const tank = add("ground", ["lancet"]);
    await run();
    const lancet = CATALOGUE[0]!;
    const was = { ...lancet };
    Object.assign(lancet, { domain: "Land" });
    try {
      await run();
      expect(await why(tank, ["lancet"])).toBeUndefined();
    } finally {
      Object.assign(lancet, was);
    }
  });

  it("sets nothing aside without a ledger row", async () => {
    known();
    await run();
    const tank = add("ground", ["lancet"]);
    ledgerDown = true;
    await expect(run()).rejects.toThrow(/ledger/);
    expect(assets.get(tank)!.kindCheck).toBeUndefined();
  });

  it("takes no more than its share in one run, the surest first", async () => {
    known();
    for (let n = 0; n < MAX_PER_RUN + 30; n++) add("ground", ["lancet"]);
    const first = await run();
    expect(first.setAside).toBe(MAX_PER_RUN);
    expect(events.at(-1)!.reason).toMatch(/more wait for the next run/);
    expect((await run()).setAside).toBeGreaterThanOrEqual(30);
  });

  it("brings a run back for good, and only what that run did", async () => {
    known();
    const one = add("ground", ["lancet"]);
    await run();
    const first = events.at(-1)!.targetId;
    clock += 3_600_000;
    vi.setSystemTime(clock);
    const two = add("ground", ["lancet"]);
    await run();
    expect((await takeBackKindRun(first)).withdrawn).toBe(true);
    expect((await takeBackKindRun(first)).withdrawn).toBe(false);
    await run();
    expect(await why(one, ["lancet"])).toBeUndefined();
    expect(await why(two, ["lancet"])).toBeTruthy();
  });

  it("stops when what it set aside proves to belong, and starts again only on new answers", async () => {
    known();
    const mine = Array.from({ length: 40 }, () => add("ground", ["lancet"]));
    await run();
    for (const i of mine) change(i, { reading: reading("system_photo", "lancet", LATER) });
    clock = Date.parse(LATER) + 1000;
    vi.setSystemTime(clock);
    const r = await run();
    expect(r.stopped).toBe(true);
    expect(versions[0]!.state).toBe("stopped");
    expect(acting()).toBeUndefined();
    expect(events.at(-1)!.action).toBe("picture_kind_version_withdrawn");
    expect((await run()).reason).toMatch(/no version is acting/);
  });

  it("is counted on what was read before it got to the picture, but not on what it learned from", async () => {
    known();
    await run();
    const apart = (await kindCheckReport()).setAside.pictures;
    clock += 3_600_000;
    vi.setSystemTime(clock);
    // Read since the training, and the check first sees them now: never set aside, mistakes all the same.
    const named = Array.from({ length: 40 }, () =>
      add("ground", ["lancet"], { reading: reading("system_photo", "lancet") }),
    );
    clock += 1000;
    vi.setSystemTime(clock);
    const r = await run();
    expect(r.stopped).toBe(false);
    expect(r.setAside).toBe(0);
    expect(assets.get(named[0]!)!.kindCheck!.not["lancet"]).toMatchObject({
      run: null,
      as: "ground",
    });
    expect(await why(named[0]!, ["lancet"])).toBeUndefined();
    expect((await kindCheckReport()).field).toMatchObject({ flagged: 40, wrong: 40 });
    expect((await kindCheckReport()).setAside.pictures).toBe(apart);
    expect((await run()).stopped).toBe(true);
  });

  it("gives way to a reader that saw something in flight where it sees nothing", async () => {
    known();
    const dot = add("none", ["lancet"]);
    await run();
    expect(await why(dot, ["lancet"])).toBeTruthy();
    change(dot, { reading: reading("launch_or_flight", undefined, LATER) });
    expect(await why(dot, ["lancet"])).toBeUndefined();
    change(dot, { reading: reading("render", undefined, LATER) });
    expect(await why(dot, ["lancet"])).toBeTruthy();
  });

  it("keeps its mistakes, and what was brought back, when an entry is merged into another", async () => {
    known();
    const lancet3 = CATALOGUE.find((d) => d.id === "lancet-3")!;
    const was = { ...lancet3 };
    delete lancet3.mergedInto;
    lancet3.scope = "unmanned";
    try {
      const mine = Array.from({ length: 40 }, () => add("ground", ["lancet-3"]));
      await run();
      clock += 3_600_000;
      vi.setSystemTime(clock);
      const back = add("ground", ["lancet-3"]);
      await run();
      await takeBackKindRun(events.at(-1)!.targetId);
      for (const i of mine) change(i, { reading: reading("system_photo", "lancet-3", LATER) });
      lancet3.mergedInto = "lancet";
      const rows = events.length;
      clock = Date.parse(LATER) + 1000;
      vi.setSystemTime(clock);
      expect((await run()).stopped).toBe(true);
      expect(events.slice(rows).map((e) => e.action)).toEqual(["picture_kind_version_withdrawn"]);
      expect(assets.get(back)!.kindCheck!.not["lancet-3"]!.released).toBeTruthy();
    } finally {
      for (const k of Object.keys(lancet3)) delete (lancet3 as never as Record<string, unknown>)[k];
      Object.assign(lancet3, was);
    }
  });

  it("does not set aside again on the entry it was merged into what the owner brought back", async () => {
    known();
    const lancet3 = CATALOGUE.find((d) => d.id === "lancet-3")!;
    const was = { ...lancet3 };
    delete lancet3.mergedInto;
    lancet3.scope = "unmanned";
    try {
      const back = add("ground", ["lancet-3"]);
      await run();
      await takeBackKindRun(events.at(-1)!.targetId);
      lancet3.mergedInto = "lancet";
      expect((await run()).setAside).toBe(0);
      expect(Object.keys(assets.get(back)!.kindCheck!.not)).toEqual(["lancet"]);
      expect(await why(back, ["lancet", "lancet-3"])).toBeUndefined();
    } finally {
      for (const k of Object.keys(lancet3)) delete (lancet3 as never as Record<string, unknown>)[k];
      Object.assign(lancet3, was);
    }
  });

  it("still counts an earlier version's mistakes after the one that replaced it is taken back", async () => {
    known();
    const mine = Array.from({ length: 40 }, () => add("ground", ["lancet"]));
    await run();
    clock += 86_400_000;
    vi.setSystemTime(clock);
    for (let n = 0; n < 220; n++)
      add("ground", ["t-90"], { reading: reading("system_photo", "t-90") });
    expect((await run()).adopted).toBe(2);
    await takeBackKindVersion(2);
    for (const i of mine) change(i, { verdicts: { lancet: { verdict: "fits", at: LATER } } });
    clock = Date.parse(LATER) + 1000;
    vi.setSystemTime(clock);
    expect((await run()).stopped).toBe(true);
    expect(versions[0]!.state).toBe("stopped");
  });

  it("does not hold a withdrawn version's mistakes against the one that acts again", async () => {
    known();
    await run();
    clock += 86_400_000;
    vi.setSystemTime(clock);
    for (let n = 0; n < 220; n++)
      add("ground", ["t-90"], { reading: reading("system_photo", "t-90") });
    const mine = Array.from({ length: 40 }, () => add("ground", ["lancet"]));
    expect((await run()).adopted).toBe(2);
    for (const i of mine) change(i, { reading: reading("system_photo", "lancet", LATER) });
    // Switched off first: nothing is answered again when the version is taken back.
    on = false;
    await takeBackKindVersion(2);
    on = true;
    clock = Date.parse(LATER) + 1000;
    vi.setSystemTime(clock);
    expect((await run()).stopped).toBe(false);
    expect(acting()!.version).toBe(1);
  });

  it("says so when the acting version looked through a model that is gone", async () => {
    known();
    await run();
    versions[0]!.model = eyesName(BOTH_EYES);
    clock += 1000;
    vi.setSystemTime(clock);
    const r = await run();
    expect(r.adopted).toBe(2);
    expect(r.reason).toMatch(/version 1 looked through an image model that is not set any more/);
    expect(r.reason).not.toMatch(/no version was acting/);
  });

  it("takes no version into use that the ledger did not take", async () => {
    known();
    ledgerDown = true;
    await expect(run()).rejects.toThrow(/ledger/);
    expect(versions).toHaveLength(0);
  });

  it("goes back to the version before when the owner takes one back", async () => {
    known();
    const tank = add("ground", ["lancet"]);
    await run();
    clock += 86_400_000;
    vi.setSystemTime(clock);
    for (let n = 0; n < 220; n++)
      add("ground", ["t-90"], { reading: reading("system_photo", "t-90") });
    expect((await run()).adopted).toBe(2);
    const rows = events.length;
    expect((await takeBackKindVersion(2)).withdrawn).toBe(true);
    expect(acting()!.version).toBe(1);
    expect(await why(tank, ["lancet"])).toBeTruthy();
    // The same pictures stay set aside under the run that did it: no second row for them.
    expect(events.slice(rows).map((e) => e.action)).toEqual(["picture_kind_version_withdrawn"]);
  });

  it("is refused when analysts kept what it would take", async () => {
    known();
    for (let n = 0; n < 60; n++)
      add("ground", ["lancet"], { verdicts: { lancet: { verdict: "fits", at: at() } } });
    const r = await run();
    expect(r.adopted).toBeNull();
    expect(r.reason).toMatch(/too many mistakes/);
  });
});

describe("the image reader's queue", () => {
  const name = (n: number, sample: boolean) => {
    for (let i = n * 1000; ; i++) if (isSample(id(i)) === sample) return id(i);
  };
  const post = (n: number, asset: string, droneIds: string[]) =>
    ({
      id: `q${n}`,
      status: "processed",
      text: "",
      createdAt: new Date(NOW - n * 1000).toISOString(),
      droneIds,
      media: [{ url: "", kind: "photo", asset, width: 640, height: 480 }],
    }) as never;
  const off = (a: string, on: string[], released?: string): [string, { kindCheck: KindCheck }] => {
    const answer: NotOnPage = { at: "", run: "r", as: "none", since: "" };
    if (released) answer.released = released;
    const not = Object.fromEntries(on.map((e) => [e, answer]));
    return [a, { kindCheck: { version: 1, shares: [1, 0, 0, 0, 0], not } }];
  };

  it("has pictures that are off every page last, and those that are still on one in their place", () => {
    const [gone, half, back, sample, plain] = [
      name(1, false),
      name(2, false),
      name(3, false),
      name(4, true),
      name(5, false),
    ];
    const posts = [
      post(1, gone, ["lancet", "f-16"]),
      // Another post carries it too, about the tank it shows.
      post(2, half, ["lancet"]),
      post(3, back, ["lancet"]),
      post(4, sample, ["lancet"]),
      post(5, plain, ["lancet"]),
      post(6, half, ["t-90"]),
    ];
    const records = new Map<string, Pick<MediaAsset, "kindCheck">>([
      off(gone, ["lancet", "f-16"]),
      off(half, ["lancet"]),
      off(back, ["lancet"], "x"),
      off(sample, ["lancet"]),
      [plain, {}],
    ]);
    // An analyst keeps it there: it waits for nothing.
    const thumb = { lancet: { verdict: "fits" as const, at: "" } };
    const kept = new Map([[gone, { ...records.get(gone)!, verdicts: thumb }]]);
    const first = [post(1, gone, ["lancet"]), post(2, plain, ["lancet"])];
    const order = (r: typeof records) => {
      const all = new Map<string, Pick<MediaAsset, "kindCheck">>(records);
      for (const [asset, record] of r) all.set(asset, record);
      return imagesToRead(first, all, NOW).map((w) => w.asset);
    };
    expect(order(new Map())).toEqual([plain, gone]);
    expect(order(kept)).toEqual([gone, plain]);
    expect(imagesToRead(posts, records, NOW).map((w) => w.asset)).toEqual([
      half,
      back,
      sample,
      plain,
      gone,
    ]);
  });
});

describe("the record", () => {
  const taken = (n: number, more: Partial<MediaAsset>): MediaAsset =>
    ({
      id: id(n),
      kindCheck: {
        version: 1,
        shares: [],
        not: { lancet: { at: at(), run: "r", as: "none", since: at() } },
      },
      ...more,
    }) as MediaAsset;

  it("counts what was said after, and a reading that names nothing decides nothing", () => {
    expect(
      kindRecord([
        taken(1, { reading: reading("system_photo", "lancet", LATER) }),
        taken(2, { reading: reading("system_photo", "t-90", LATER) }),
        taken(3, { reading: reading("people", undefined, LATER) }),
        taken(4, { reading: reading("system_photo", undefined, LATER) }),
        taken(5, { reading: reading("system_photo", "lancet", "2026-01-01") }),
        taken(6, {
          reading: reading("system_photo", "lancet", LATER),
          verdicts: { lancet: { verdict: "not_this", at: LATER } },
        }),
      ]),
    ).toEqual({ flagged: 4, wrong: 1 });
    // What looked empty to the check and flew for the reader; what shows little either way.
    expect(
      kindRecord([
        taken(1, { reading: reading("launch_or_flight", undefined, LATER) }),
        taken(2, { reading: reading("screenshot", undefined, LATER) }),
        taken(3, { reading: reading("infographic", undefined, LATER) }),
        taken(4, { mark: { value: "system", at: LATER } }),
        taken(5, {
          mark: { value: "irrelevant", at: LATER },
          reading: reading("launch_or_flight", undefined, LATER),
        }),
      ]),
    ).toEqual({ flagged: 3, wrong: 2 });
    expect(kindStanding({ flagged: 30, wrong: 9 })).toBe("over budget");
  });
});

describe("the copies of a photograph", () => {
  it("are set aside on the page any of them was, and brought back together", () => {
    const check = (on: string, released?: string): KindCheck => ({
      version: 1,
      shares: [0, 0, 0, 1, 0],
      not: {
        [on]: { at: "", run: "r", as: "ground", since: "", ...(released ? { released } : {}) },
      },
    });
    const a = { id: "a", kindCheck: check("lancet") } as unknown as MediaAsset;
    const b = { id: "b", kindCheck: check("frigate") } as unknown as MediaAsset;
    const both = groupRecord(
      { asset: "b", assets: ["a", "b"] },
      new Map([
        ["a", a],
        ["b", b],
      ]),
    );
    expect(placementOf(both, new Set(["lancet"])).setAside).toBe(true);
    const back = { ...b, kindCheck: check("lancet", "x") };
    const free = groupRecord(
      { asset: "b", assets: ["a", "b"] },
      new Map([
        ["a", a],
        ["b", back],
      ]),
    );
    expect(placementOf(free, new Set(["lancet"])).setAside).toBe(false);
  });

  it("weights are read as one row per kind, each ending in its constant", () => {
    const w = new Float32Array(5 * 3);
    w[1 * 3 + 2] = 5;
    const shares = kindShares(w, new Float32Array(2));
    expect(shares.indexOf(Math.max(...shares))).toBe(1);
    expect(shares.reduce((x, y) => x + y, 0)).toBeCloseTo(1);
  });
});
