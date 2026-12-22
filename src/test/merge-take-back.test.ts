// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";
import { repeatedCandidates } from "@/entities/drone/candidate-repeats";
import type { Adjudicator, IntelExtractor } from "@/shared/contracts/ai";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import {
  recordCatalogDecisions,
  takeBackMerge,
} from "@/shared/infra/autonomy/catalog-decisions.server";
import { autoTriage } from "@/shared/infra/ingest/auto-triage";
import { recordMention } from "@/shared/infra/ingest/pipeline";
import { mergeFacts } from "@/shared/infra/ingest/pipeline-actions";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

// In the past: the merge stamps the real clock, and a report is always read before it is merged.
const NOW = Date.parse("2026-01-22T12:00:00Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

const entry = (): Drone => ({
  id: "geran-5",
  name: "Geran-5",
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: ["RU"],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [{ role: "video", band: "5.8 GHz video" }],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: iso(NOW),
  updatedAt: iso(NOW),
});

const reading = (id: string, e: Partial<Extraction> = {}, over: Partial<Candidate> = {}) =>
  ({
    id,
    dispatchId: `post-${id}`,
    raw: `Report ${id}: the Geran-5 has a range of 1000 km.`,
    source: `Outlet ${id} · https://example.com/${id}`,
    createdAt: iso(NOW - HOUR),
    tier: 2,
    status: "pending",
    ...over,
    extraction: {
      name: "Geran-5",
      matchId: "geran-5",
      aliases: [],
      operators: [],
      specs: [
        {
          key: "range",
          label: "Range",
          value: 1000,
          unit: "km",
          evidence: "a range of 1000 km",
        },
      ],
      rfBands: [],
      confidence: 0.7,
      rationale: `read ${id}`,
      metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
      ...e,
    },
  }) satisfies Candidate;

/** Everything a merge can write, in one reading. */
const full: Partial<Extraction> = {
  aliases: ["Kometa-X"],
  operators: ["IR"],
  origin: "IR",
  manufacturer: "Alabuga",
  propulsion: "turbojet",
  installation: "ground launcher",
  components: [{ part: "engine", manufacturer: "Telefly", origin: "CN" }],
  payloads: [{ name: "warhead", weightKg: 90 }],
  sensors: [{ name: "nose camera", category: "camera" }],
  events: [{ kind: "strike", date: "2026-01-01", country: "UA", evidence: "it struck Kyiv" }],
  rfBands: ["5.8 GHz video", "GPS L1"],
  specs: [
    { key: "range", label: "Range", value: 1000, unit: "km", evidence: "a range of 1000 km" },
    {
      key: "missiles_fired",
      label: "Missiles fired",
      value: 2800,
      evidence: "launched 2,800 drones in August",
    },
  ],
};

const yes: Adjudicator = async () => ({ same: true, confidence: 0.95 });

/** The stores the sync writes and the server reads, with a ledger that links withdrawals. */
async function world(candidates: Candidate[]) {
  const store = new LocalStorageStore();
  await store.seed("drones", [entry()]);
  await store.seed("candidates", candidates);
  Object.assign(store, {
    loadByIds: async (c: "drones" | "candidates", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes(v.doc.id)),
  });
  const events: AutonomyEvent[] = [];
  let failing = 0;
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    },
    ledger: {
      ...nullLedgerRepo,
      append: async (e: LedgerRecord) => {
        if (failing-- > 0) throw new Error("ledger down");
        const id = `e${events.length + 1}`;
        events.push({ ...e, id, at: iso(NOW) } as unknown as AutonomyEvent);
        return id;
      },
      page: async ({ actions, target }) => ({
        events: events.filter((e) => actions!.includes(e.action) && e.targetId === target),
        nextCursor: null,
      }),
      markReversed: async (withdrawal, applied, _c, targetId) => {
        const by = events.filter((e) => e.action === withdrawal && e.targetId === targetId).at(-1)!;
        events.find((e) => e.action === applied && e.targetId === targetId)!.reversedBy = by.id;
      },
    },
  });
  const drone = async () => (await store.load("drones"))![0]!.doc;
  const candidate = async (id: string) =>
    (await store.load("candidates"))!.find((v) => v.doc.id === id)!.doc;
  const edit = async (fn: (d: Drone) => Drone) => {
    const [row] = (await store.load("drones"))!;
    await store.put("drones", fn(row!.doc), row!.rev);
  };
  /** One sync's triage over what is stored, written back, with its ledger rows. */
  const sync = async (adjudicate: Adjudicator = yes, now = NOW) => {
    const ds = new Map((await store.load("drones"))!.map((v) => [v.doc.id, v]));
    const cs = new Map((await store.load("candidates"))!.map((v) => [v.doc.id, v]));
    const d = memory(
      [...ds.values()].map((v) => v.doc),
      [...cs.values()].map((v) => v.doc),
    );
    const report = await autoTriage(d, { now, drain: true, adjudicate });
    for (const x of d.drones.list()) await store.put("drones", x, ds.get(x.id)?.rev ?? null);
    for (const x of d.candidates.list())
      await store.put("candidates", x, cs.get(x.id)?.rev ?? null);
    await recordCatalogDecisions(report.decisions ?? []);
    return report;
  };
  const add = (c: Candidate) => store.put("candidates", c, null);
  const failLedger = (times: number) => void (failing = times);
  return { store, events, drone, candidate, edit, sync, add, failLedger };
}

function memory(ds: Drone[], cs: Candidate[]) {
  return {
    drones: {
      list: () => ds,
      get: (id: string) => ds.find((x) => x.id === id),
      search: () => ds,
      remove: () => {},
      upsert: (x: Drone) => {
        const i = ds.findIndex((y) => y.id === x.id);
        if (i < 0) ds.push(x);
        else ds[i] = x;
      },
    },
    candidates: {
      list: () => cs,
      add: (c: Candidate) => void cs.push(c),
      update: (id: string, patch: Partial<Candidate>) => {
        const i = cs.findIndex((c) => c.id === id);
        cs[i] = { ...cs[i]!, ...patch };
      },
      remove: () => {},
    },
  };
}

// The count of sources behind a claim is stamped when it is checked; the hourly run counts it again.
const TIMES = new Set(["updatedAt", "firstSeen", "lastSeen", "date", "at", "independentSources"]);
const UUID = /[0-9a-f]{8}-[0-9a-f-]{27}/g;
/** An entry without its times, new ids masked, and lists in one order. */
function plain(v: unknown): unknown {
  if (typeof v === "string") return v.replace(UUID, "#");
  if (Array.isArray(v))
    return v.map(plain).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => !TIMES.has(k))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => [k, plain(x)]),
  );
}

/** The entry as it is stored, ids and all; a list it never had comes back empty. */
const bare = (d: Drone) =>
  Object.fromEntries(
    Object.entries(d).filter(
      ([k, v]) => k !== "updatedAt" && !(Array.isArray(v) && v.length === 0),
    ),
  );

const earlier = () => reading("first", { payloads: [{ name: "fuel tank" }] });

beforeEach(() => localStorage.clear());
afterEach(() => setServerServices(null));

describe("taking a merged report back", () => {
  it("gives the entry back as it was, and the reading back to the queue", async () => {
    const w = await world([earlier()]);
    await w.sync();
    const before = await w.drone();
    await w.add(reading("a", full));
    await w.sync();
    const merged = await w.drone();
    expect(merged).toMatchObject({ manufacturer: "Alabuga", propulsion: "turbojet" });
    expect(merged.activity).toHaveLength(1);
    expect(merged.reportedEvents).toHaveLength(1);
    expect(merged.originClaims).toHaveLength(1);
    expect(merged.rf).toHaveLength(2);
    expect(merged.rf[0]!.freqMHz).toBeDefined();
    const row = w.events.at(-1)!;
    expect(row).toMatchObject({ targetId: "geran-5/a", reversible: true });

    expect(await takeBackMerge("geran-5/a")).toEqual({ withdrawn: true, reason: "taken back" });
    expect(bare(await w.drone())).toEqual(bare(before));
    const back = await w.candidate("a");
    expect(back).toMatchObject({
      status: "pending",
      refusedEntryId: "geran-5",
      refusedBy: "analyst",
    });
    expect([back.resolvedInto, back.resolvedBy, back.extraction.matchId]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Its own ledger row, linked, and by a person: an independent finder for the error rate.
    const undo = w.events.at(-1)!;
    expect(undo).toMatchObject({ action: "candidate_merge_withdrawn", actorKind: "analyst" });
    expect((undo.before as { taken: string[] }).taken).toContain("operator|IR");
    expect(row.reversedBy).toBe(undo.id);
    expect(await takeBackMerge("geran-5/a")).toEqual({
      withdrawn: false,
      reason: "it is already taken back",
    });
  });

  it("keeps what a report merged in between states, as that report's", async () => {
    const other = reading("b", { ...full, manufacturer: "Kupol", installation: "truck" });
    const without = await world([earlier()]);
    await without.sync();
    await without.add(other);
    await without.sync();
    const expected = await without.drone();

    localStorage.clear();
    const w = await world([earlier()]);
    await w.sync();
    const before = await w.drone();
    await w.add(reading("a", full));
    await w.sync();
    await w.add(other);
    await w.sync();
    expect((await w.drone()).payloads!.at(-1)).toMatchObject({ sourceId: "post-a" });
    await takeBackMerge("geran-5/a");
    expect(plain(await w.drone())).toEqual(plain(expected));
    expect((await w.drone()).payloads!.at(-1)).toMatchObject({ sourceId: "post-b" });

    // What it took over is now its own, so taking that back as well leaves nothing behind.
    await takeBackMerge("geran-5/b");
    expect(bare(await w.drone())).toEqual(bare(before));
  });

  it("does not bring back what somebody removed, though another report states it", async () => {
    const w = await world([reading("a", full), reading("b", full)]);
    await w.sync();
    await w.edit((d) => ({ ...d, operators: d.operators.filter((o) => o !== "IR"), payloads: [] }));
    await takeBackMerge("geran-5/a");
    expect(await w.drone()).toMatchObject({ operators: ["RU"], payloads: [] });
    expect((await w.drone()).components).toHaveLength(1);
  });

  it("takes out what an earlier report states but the entry had gone without", async () => {
    const w = await world([reading("b", full)]);
    await w.sync();
    await w.edit((d) => ({ ...d, payloads: [] }));
    await w.add(reading("a", full));
    await w.sync();
    expect((await w.drone()).payloads).toHaveLength(1);
    await takeBackMerge("geran-5/a");
    expect(await w.drone()).toMatchObject({ payloads: [], manufacturer: "Alabuga" });
  });

  it("keeps an analyst's word given after the merge", async () => {
    const w = await world([reading("a", full)]);
    await w.sync();
    const review = { verdict: "confirmed", at: iso(NOW), by: "analyst" } as const;
    await w.edit((d) => ({
      ...d,
      manufacturer: "Kupol",
      specs: d.specs.map((s) => ({ ...s, claims: s.claims.map((c) => ({ ...c, review })) })),
      aliasClaims: d.aliasClaims!.map((c) => ({
        ...c,
        status: "rejected",
        review: review as never,
      })),
      payloads: d.payloads!.map((p) => ({ ...p, kept: { by: "analyst", at: iso(NOW) } })),
    }));
    await takeBackMerge("geran-5/a");
    const d = await w.drone();
    expect(d.manufacturer).toBe("Kupol");
    expect(d.specs.flatMap((s) => s.claims)).toHaveLength(1);
    expect(d.aliasClaims).toHaveLength(1);
    expect(d.payloads).toHaveLength(1);
    expect(d.operators).toEqual(["RU"]);
  });

  it("writes nothing when the entry changed since it was read", async () => {
    const w = await world([reading("a", full)]);
    await w.sync();
    const load = w.store.load.bind(w.store);
    // Another writer gets in between the read of the entry and the write.
    w.store.load = (async (c: "drones") => {
      if ((c as string) === "candidates") {
        w.store.load = load;
        await w.edit((d) => ({ ...d, summary: "edited" }));
      }
      return load(c);
    }) as typeof load;
    expect(await takeBackMerge("geran-5/a")).toMatchObject({ withdrawn: false });
    expect(await w.drone()).toMatchObject({ summary: "edited", manufacturer: "Alabuga" });
    expect(await w.candidate("a")).toMatchObject({ status: "merged" });
    expect(w.events.at(-1)!.action).toBe("candidate_auto_merged");
    expect(await takeBackMerge("geran-5/a")).toMatchObject({ withdrawn: true });
    expect(await w.drone()).toMatchObject({ summary: "edited", operators: ["RU"] });
  });

  it("keeps what a report the pipeline read just before states, when its write landed after", async () => {
    const w = await world([reading("a", full)]);
    await w.sync();
    // Read while the merge ran, met a conflict and was written on top of it: no line of its own.
    const read = new Date(Date.now() - 60_000).toISOString();
    const c = reading(
      "p",
      { operators: ["IR"] },
      { createdAt: read, status: "merged", resolvedInto: "geran-5", resolvedBy: "auto" },
    );
    await w.add(c);
    await w.edit((d) => mergeFacts(d, c, c.extraction));
    await takeBackMerge("geran-5/a");
    expect((await w.drone()).operators).toEqual(["RU", "IR"]);
    expect((await w.drone()).manufacturer).toBeUndefined();
  });

  it("keeps nothing for a report that was only recorded as a mention", async () => {
    const w = await world([reading("a", full)]);
    await w.sync();
    const c = reading("m", full, { createdAt: new Date(Date.now() + 1000).toISOString() });
    const d = memory([await w.drone()], [c]);
    recordMention(c, "geran-5", d as unknown as PipelineDeps);
    await w.edit(() => d.drones.get("geran-5")!);
    await w.add(d.candidates.list()[0]!);
    await takeBackMerge("geran-5/a");
    expect(await w.drone()).toMatchObject({ operators: ["RU"], components: [], payloads: [] });
  });

  it("takes out an origin the catalogue repair recorded for it after the merge", async () => {
    const w = await world([reading("a", { operators: ["IR"] })]);
    await w.sync();
    const claim = { country: "IR", source: "x", candidateId: "a", at: iso(NOW) };
    const other = { ...claim, candidateId: "z" };
    await w.edit((d) => ({ ...d, originClaims: [claim, other] }));
    await takeBackMerge("geran-5/a");
    expect((await w.drone()).originClaims).toEqual([other]);
  });

  it("finishes on a second call when the reading could not be written after the entry", async () => {
    const w = await world([reading("a", full)]);
    await w.sync();
    const put = w.store.put.bind(w.store);
    w.store.put = (async (c: "drones", ...rest: [Drone, number]) => {
      if ((c as string) === "candidates") throw new Error("connection lost");
      return put(c, ...rest);
    }) as typeof put;
    await expect(takeBackMerge("geran-5/a")).rejects.toThrow("connection lost");
    w.store.put = put;
    expect((await w.drone()).operators).toEqual(["RU"]);
    expect(await w.candidate("a")).toMatchObject({ status: "merged" });
    expect(await takeBackMerge("geran-5/a")).toMatchObject({ withdrawn: true });
    expect(await w.candidate("a")).toMatchObject({ status: "pending", refusedBy: "analyst" });
    expect(w.events.filter((e) => e.action === "candidate_merge_withdrawn")).toHaveLength(1);
  });

  it("says when the ledger did not record it, and records it on a second call", async () => {
    const w = await world([reading("a", full)]);
    await w.sync();
    w.failLedger(1);
    expect(await takeBackMerge("geran-5/a")).toMatchObject({ withdrawn: false });
    expect(await w.candidate("a")).toMatchObject({ status: "pending" });
    expect(await takeBackMerge("geran-5/a")).toMatchObject({ withdrawn: true });
    expect(w.events.at(-1)).toMatchObject({
      action: "candidate_merge_withdrawn",
      after: { returnedToQueue: ["a"] },
    });
    expect(w.events[0]!.reversedBy).toBe(w.events.at(-1)!.id);
  });

  it("changes the entry and the ledger once on a double click", async () => {
    const w = await world([earlier(), reading("a", full)]);
    await w.sync();
    const both = await Promise.all([takeBackMerge("geran-5/a"), takeBackMerge("geran-5/a")]);
    expect(both.filter((r) => r.withdrawn)).toHaveLength(1);
    expect(w.events.filter((e) => e.action === "candidate_merge_withdrawn")).toHaveLength(1);
    expect((await w.drone()).evolution.map((e) => e.intake?.candidateId)).toEqual(["first"]);
    expect(await w.candidate("first")).toMatchObject({ status: "merged" });
  });

  it("takes every report of a corroborated group out in one step", async () => {
    const unmatched = (id: string) => {
      const c = reading(id, { ...full, aliases: [] });
      delete (c.extraction as Extraction).matchId;
      return c;
    };
    const w = await world([unmatched("a"), unmatched("b")]);
    const report = await w.sync(async () => ({ same: false, confidence: 0 }));
    expect(report.corroborated).toBe(1);
    const row = w.events.at(-1)!;
    expect(row).toMatchObject({ actor: "triage:corroboration", reversible: true });
    await takeBackMerge(row.targetId);
    expect((await w.drone()).specs).toEqual([]);
    expect((await w.drone()).operators).toEqual(["RU"]);
    expect([(await w.candidate("a")).status, (await w.candidate("b")).status]).toEqual([
      "pending",
      "pending",
    ]);
  });
});

describe("a report taken back is not filed there again", () => {
  const takenOut = async () => {
    // Asked under an earlier question, so a new version would ask again if a model had refused it.
    const w = await world([reading("a", full, { nameMatchedAt: iso(NOW) })]);
    await w.sync();
    await takeBackMerge("geran-5/a");
    const [row] = (await w.store.load("candidates"))!;
    const { adjudicationVersion: _v, nameMatchedAt: _n, ...old } = row!.doc;
    void [_v, _n];
    await w.store.put("candidates", old, row!.rev);
    return w;
  };

  it("by a question, a second outlet or age, however often the sync runs", async () => {
    const w = await takenOut();
    const second = reading("b", full);
    delete (second.extraction as Extraction).matchId;
    await w.add(second);
    let asked = 0;
    const count: Adjudicator = async (c) => {
      if (c.id === "a") asked++;
      return { same: c.id === "a", confidence: 0.95 };
    };
    for (const hours of [0, 1, 2]) await w.sync(count, NOW + hours * HOUR);
    expect(asked).toBe(0);
    expect(await w.candidate("a")).toMatchObject({ status: "pending", refusedBy: "analyst" });
  });

  it("but may be asked about another entry of its name, whose refusal does not replace the first", async () => {
    // A deep model asked about it before the merge; that answer was about the entry it left.
    const w = await world([reading("a", { name: "Izdeliye 30" })]);
    await w.sync();
    await takeBackMerge("geran-5/a");
    const y = { ...entry(), id: "izdeliye-30", name: "Izdeliye 30" };
    await w.store.put("drones", y, null);
    const asked: string[] = [];
    await w.sync(async (_c, target) => {
      asked.push(target.id);
      return { same: false, confidence: 0.95 };
    });
    expect(asked).toEqual(["izdeliye-30"]);
    const c = await w.candidate("a");
    expect(c.extraction.matchId).toBeUndefined();
    expect(c).toMatchObject({ refusedEntryId: "geran-5", refusedBy: "analyst" });
  });

  it("by a later reading of the same post, which a sure match would merge at once", async () => {
    const w = await takenOut();
    const old = await w.candidate("a");
    const again = reading("again", full).extraction;
    const engine: IntelExtractor = {
      label: "test",
      tier: 1,
      extract: async () => ({ ...again, confidence: 0.97 }),
    };
    const read = async (dispatchId: string) => {
      const d = memory([await w.drone()], [old]);
      const deps = {
        ...d,
        tier1: engine,
        tier2: engine,
        heuristicFirst: false,
        escalationThreshold: 0,
        autoMergeThreshold: 0.85,
        autoPromoteThreshold: 0.9,
      } as unknown as PipelineDeps;
      return await runTwoTier(old.raw, old.source, deps, { dispatchId });
    };
    const same = await read("post-a");
    expect(same.kind).toBe("queued");
    expect(same.candidate).toMatchObject({ refusedEntryId: "geran-5", refusedBy: "analyst" });
    expect((await read("post-z")).kind).toBe("auto-merged");
    // The refusal is what later readings look up, so a repeat of it does not remove it.
    const later = { ...old, id: "later", createdAt: iso(NOW), refusedBy: undefined };
    expect(repeatedCandidates([old, later as unknown as Candidate])).toEqual([]);
  });
});

describe("a merge without a record of what it added", () => {
  it("says it cannot be taken back", async () => {
    const w = await world([]);
    await recordCatalogDecisions([
      {
        kind: "merged",
        by: "pipeline",
        droneId: "geran-5",
        droneName: "Geran-5",
        candidateId: "p",
        dispatchId: "post-p",
        confidence: 0.95,
        source: "x",
      },
    ]);
    expect(w.events[0]).toMatchObject({ targetId: "geran-5", reversible: false });
    expect(await takeBackMerge("geran-5/p")).toMatchObject({ withdrawn: false });
  });
});
