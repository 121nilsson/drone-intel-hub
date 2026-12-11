import { describe, expect, it } from "vitest";
import {
  autoTriage,
  MAX_REFERENCE_PROMOTIONS,
  triageSummary,
} from "@/shared/infra/ingest/auto-triage";
import {
  candidateClock,
  queueStandings,
  returnToQueuePatch,
  setAsideByTheSystem,
  undoReturnPatch,
} from "@/entities/drone/queue-standing";
import type { MissingSystem } from "@/entities/drone/recall";
import type { Adjudicator } from "@/shared/contracts/ai";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const old = (days: number) => iso(NOW - days * DAY);

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "UA",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: old(90),
  updatedAt: old(90),
  ...over,
});
const extraction = (over: Partial<Extraction> = {}): Extraction => ({
  aliases: [],
  operators: [],
  specs: [],
  rfBands: [],
  confidence: 0.6,
  rationale: "",
  metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
  ...over,
});
const candidate = (id: string, source: string, over: Partial<Candidate> = {}): Candidate => ({
  id,
  raw: "report",
  source: `${source} · https://example.com/${id}`,
  createdAt: old(1),
  tier: 2,
  extraction: extraction({ name: "Vampire" }),
  status: "pending",
  ...over,
});
function deps(drones: Drone[], candidates: Candidate[]) {
  const ds = [...drones];
  const cs = [...candidates];
  return {
    drones: {
      list: () => ds,
      get: (id: string) => ds.find((d) => d.id === id),
      search: () => ds,
      remove: () => {},
      upsert: (d: Drone) => {
        const i = ds.findIndex((x) => x.id === d.id);
        if (i >= 0) ds[i] = d;
        else ds.push(d);
      },
    },
    candidates: {
      list: () => cs,
      add: (c: Candidate) => void cs.push(c),
      update: (id: string, patch: Partial<Candidate>) => {
        const i = cs.findIndex((c) => c.id === id);
        if (i >= 0) cs[i] = { ...cs[i]!, ...patch };
      },
      remove: () => {},
    },
  };
}
const byId = (d: ReturnType<typeof deps>, id: string) =>
  d.candidates.list().find((c) => c.id === id)!;

describe("set aside by the system", () => {
  const aside = (id: string, at: string, reason: NonNullable<Candidate["agedOut"]>["reason"]) =>
    candidate(id, "A", { status: "discarded", resolvedBy: "auto", agedOut: { at, reason } });

  it("lists only the system's own age-outs, newest first, capped, with a count per reason", () => {
    const list = setAsideByTheSystem(
      [
        aside("a", old(5), "not_a_system"),
        aside("b", old(2), "uncorroborated"),
        aside("c", old(3), "uncorroborated"),
        candidate("mine", "A", { status: "discarded", resolvedBy: "analyst" }),
        candidate("mine2", "A", {
          status: "discarded",
          resolvedBy: "analyst",
          agedOut: { at: old(1), reason: "not_a_system" },
        }),
        candidate("old-auto", "A", { status: "discarded", resolvedBy: "auto" }),
        candidate("pending", "A"),
      ],
      2,
    );
    expect(list.total).toBe(3);
    expect(list.items.map((c) => c.id)).toEqual(["b", "c"]);
    expect(list.byReason.map((r) => [r.reason, r.count])).toEqual([
      ["uncorroborated", 2],
      ["not_a_system", 1],
    ]);
  });

  it("a returned candidate leaves the list, and undo puts it back", () => {
    const c = aside("a", old(5), "not_a_system");
    const d = deps([], [c]);
    d.candidates.update("a", returnToQueuePatch(iso(NOW)));
    expect(byId(d, "a")).toMatchObject({ status: "pending", restoredAt: iso(NOW) });
    expect(byId(d, "a").agedOut).toBeUndefined();
    expect(byId(d, "a").resolvedBy).toBeUndefined();
    expect(setAsideByTheSystem(d.candidates.list()).total).toBe(0);
    d.candidates.update("a", undoReturnPatch(c));
    expect(setAsideByTheSystem(d.candidates.list()).total).toBe(1);
  });

  it("gives a returned candidate a fresh clock for every age rule", async () => {
    const returned = (id: string, name: string, over: Partial<Candidate> = {}) =>
      candidate(id, "A", {
        createdAt: old(40),
        restoredAt: iso(NOW - DAY),
        extraction: extraction({ name, ...(over.extraction ?? {}) }),
        ...over,
      });
    const d = deps(
      [],
      [
        returned("org", "Azov Brigade"),
        returned("alone", "Scorpion"),
        returned("weak", "Hornet", { extraction: extraction({ name: "Hornet", confidence: 0.2 }) }),
      ],
    );
    expect(candidateClock(byId(d, "org"))).toBe(NOW - DAY);
    await autoTriage(d, { now: NOW, drain: true });
    expect(d.candidates.list().every((c) => c.status === "pending")).toBe(true);
    // 7 days after the return the not-a-system class is set aside again, and the weak one too.
    await autoTriage(d, { now: NOW + 7 * DAY, drain: true });
    expect(byId(d, "org").status).toBe("discarded");
    expect(byId(d, "weak").status).toBe("discarded");
    expect(byId(d, "alone").status).toBe("pending");
    // The 30-day rule counts from the return too.
    await autoTriage(d, { now: NOW - DAY + 29 * DAY, drain: true });
    expect(byId(d, "alone").status).toBe("pending");
    await autoTriage(d, { now: NOW - DAY + 31 * DAY, drain: true });
    expect(byId(d, "alone").agedOut?.reason).toBe("uncorroborated");
  });

  it("a candidate older than its return still ages from the return, not the creation", () => {
    const s = queueStandings({
      candidates: [
        candidate("org", "A", {
          createdAt: old(40),
          restoredAt: iso(NOW),
          extraction: extraction({ name: "Azov Brigade" }),
        }),
      ],
      drones: [],
      now: NOW,
    });
    expect(s.get("org")?.ageOut?.due).toBe(NOW + 7 * DAY);
  });
});

describe("a new name that is now a catalogue name", () => {
  const yes: Adjudicator = async () => ({ same: true, confidence: 0.9 });

  it("is matched to the entry and merged when the deep model says yes", async () => {
    const d = deps([drone("vampire", { name: "Vampire" })], [candidate("a", "Alpha")]);
    const rep = await autoTriage(d, { now: NOW, drain: true, adjudicate: yes });
    expect(rep.nameMatched).toBe(1);
    expect(rep.adjudicatedMerged).toBe(1);
    expect(byId(d, "a")).toMatchObject({ status: "merged", resolvedBy: "auto" });
    expect(byId(d, "a").extraction.rationale).toContain(
      "matched by name to Vampire after the entry appeared",
    );
  });

  it("is released as a new name on a confident no, and is not matched again", async () => {
    const d = deps([drone("vampire", { name: "Vampire" })], [candidate("a", "Alpha")]);
    let calls = 0;
    const no: Adjudicator = async () => (calls++, { same: false, confidence: 0.95 });
    await autoTriage(d, { now: NOW, drain: true, adjudicate: no });
    expect(byId(d, "a").extraction.matchId).toBeUndefined();
    expect(byId(d, "a").status).toBe("pending");
    const again = await autoTriage(d, { now: NOW, drain: true, adjudicate: no });
    expect(again.nameMatched).toBe(0);
    expect(calls).toBe(1);
    expect(byId(d, "a").extraction.matchId).toBeUndefined();
  });

  it("is only matched, and shows its own standing, when no model is available this run", async () => {
    const d = deps([drone("vampire", { name: "Vampire" })], [candidate("a", "Alpha")]);
    await autoTriage(d, { now: NOW, drain: true });
    expect(byId(d, "a").extraction.matchId).toBe("vampire");
    const s = queueStandings({
      candidates: d.candidates.list(),
      drones: d.drones.list(),
      now: NOW,
    });
    expect(s.get("a")?.standing).toBe("known_name");
    const before = candidate("b", "Alpha");
    const unmatched = queueStandings({
      candidates: [before],
      drones: [drone("vampire", { name: "Vampire" })],
      now: NOW,
    });
    expect(unmatched.get("b")?.standing).toBe("known_name");
  });

  it("uses the entry's own name or cyrillic name, never an alias, never a shared key", async () => {
    const alias = deps(
      [drone("x", { name: "Other", aliases: ["Vampire"] })],
      [candidate("a", "Alpha")],
    );
    expect((await autoTriage(alias, { now: NOW, drain: true, adjudicate: yes })).nameMatched).toBe(
      0,
    );

    const shared = deps(
      [drone("v1", { name: "Vampire" }), drone("v2", { name: "Вампир" })],
      [candidate("a", "Alpha")],
    );
    expect((await autoTriage(shared, { now: NOW, drain: true, adjudicate: yes })).nameMatched).toBe(
      0,
    );

    const cyr = deps(
      [drone("v1", { name: "Other", cyrillic: "Вампир" })],
      [candidate("a", "Alpha")],
    );
    expect((await autoTriage(cyr, { now: NOW, drain: true, adjudicate: yes })).nameMatched).toBe(1);
  });

  it("never matches a numbered sibling", async () => {
    const d = deps(
      [drone("l3", { name: "Lancet-3" })],
      [candidate("a", "Alpha", { extraction: extraction({ name: "Lancet-1" }) })],
    );
    expect((await autoTriage(d, { now: NOW, drain: true, adjudicate: yes })).nameMatched).toBe(0);
  });

  it("leaves a corroborated name to corroboration, and does nothing with the drain off", async () => {
    const two = deps(
      [drone("vampire", { name: "Vampire" })],
      [candidate("a", "Alpha"), candidate("b", "Beta")],
    );
    const rep = await autoTriage(two, { now: NOW, drain: true });
    expect(rep.nameMatched).toBe(0);
    expect(rep.corroborated).toBe(1);

    const off = deps([drone("vampire", { name: "Vampire" })], [candidate("a", "Alpha")]);
    const r = await autoTriage(off, { now: NOW, adjudicate: yes });
    expect(r.nameMatched).toBe(0);
    expect(byId(off, "a").status).toBe("pending");
  });
});

describe("reference promotions are paced", () => {
  const names = [
    "Alphacraft",
    "Bravocraft",
    "Charlie",
    "Deltawing",
    "Echohawk",
    "Foxtrotter",
    "Golfstar",
  ];
  const missing = (): MissingSystem[] =>
    names.map((n, i) => ({
      name: n,
      labels: { en: n },
      qid: `Q${i}`,
      origin: "UA",
      class: "UAV",
      outcome: "never_seen",
    }));

  it("promotes at most the cap a run, counts the rest, and takes them next run", async () => {
    expect(MAX_REFERENCE_PROMOTIONS).toBe(5);
    const d = deps(
      [],
      names.map((n, i) =>
        candidate(`c${i}`, `Outlet${i}`, { extraction: extraction({ name: n }) }),
      ),
    );
    const first = await autoTriage(d, { now: NOW, drain: true, reference: missing() });
    expect(first.referencePromoted).toBe(5);
    expect(first.referenceDeferred).toBe(2);
    expect(triageSummary(first)).toContain("2 reference promotions left for the next run");
    const second = await autoTriage(d, { now: NOW, drain: true, reference: missing() });
    expect(second.referencePromoted).toBe(2);
    expect(second.referenceDeferred).toBe(0);
    expect(d.drones.list()).toHaveLength(7);
  });
});
