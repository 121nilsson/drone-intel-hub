import { describe, expect, it } from "vitest";
import { AGE_OUT_MS, autoTriage, triageSummary } from "@/shared/infra/ingest/auto-triage";
import { LONG_AGE_OUT_MS, learnedNegativeKeys } from "@/entities/drone/queue-standing";
import type { MissingSystem } from "@/entities/drone/recall";
import type { Adjudicator } from "@/shared/contracts/ai";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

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
  createdAt: iso(NOW - 90 * DAY),
  updatedAt: iso(NOW - 90 * DAY),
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
  createdAt: iso(NOW - DAY),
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

const d_statuses = (d: ReturnType<typeof deps>) =>
  d.candidates
    .list()
    .map((c) => c.status)
    .sort();
const old = (days: number) => iso(NOW - days * DAY);
const heuristic = { schemaVersion: 2, engine: "heuristic" as const, analyzedAt: "" };

describe("queue drain: the switch", () => {
  it("off means today's behaviour: only a weak candidate ages out, nothing else is touched", async () => {
    let asked = 0;
    const second: Adjudicator = async () => (asked++, { same: true, confidence: 0.95 });
    let handed = 0;
    const d = deps(
      [drone("lancet-3")],
      [
        candidate("org", "A", {
          createdAt: old(40),
          extraction: extraction({ name: "Azov Brigade" }),
        }),
        candidate("one", "A", { createdAt: old(40), extraction: extraction({ name: "Scorpion" }) }),
        candidate("heur", "A", {
          createdAt: old(40),
          dispatchId: "d1",
          extraction: extraction({ name: "Mosquito", metadata: heuristic }),
        }),
        candidate("asked", "A", {
          createdAt: old(40),
          adjudicatedAt: old(30),
          extraction: extraction({ name: "Lancet", matchId: "lancet-3" }),
        }),
        candidate("weak", "A", {
          createdAt: old(10),
          extraction: extraction({ name: "Hornet", confidence: 0.2 }),
        }),
      ],
    );
    const rep = await autoTriage(d, {
      now: NOW,
      drain: false,
      adjudicateSecond: second,
      reference: [
        { name: "Scorpion", labels: {}, qid: "Q1", origin: "UA", class: "x", outcome: "missing" },
      ],
      posts: {
        state: () => ({ hasText: true, handedBack: false, queued: false }),
        handBack: () => void handed++,
      },
    });
    expect(asked).toBe(0);
    expect(handed).toBe(0);
    expect(rep.agedOut).toBe(1);
    expect(rep.referencePromoted).toBe(0);
    expect(d.candidates.list().map((c) => [c.id, c.status])).toEqual([
      ["org", "pending"],
      ["one", "pending"],
      ["heur", "pending"],
      ["asked", "pending"],
      ["weak", "discarded"],
    ]);
    expect(byId(d, "weak").agedOut?.reason).toBe("low_confidence");
    expect(d.drones.list().map((x) => x.id)).toEqual(["lancet-3"]);
  });

  it("an omitted drain option is off", async () => {
    const d = deps(
      [],
      [
        candidate("org", "A", {
          createdAt: old(40),
          extraction: extraction({ name: "Azov Brigade" }),
        }),
      ],
    );
    await autoTriage(d, { now: NOW });
    expect(byId(d, "org").status).toBe("pending");
  });
});

describe("queue drain: classes that cannot resolve", () => {
  const unresolvable = (age: number) => [
    candidate("org", "A", {
      createdAt: old(age),
      extraction: extraction({ name: "Azov Brigade", confidence: 0.95 }),
    }),
    candidate("none", "A", { createdAt: old(age), extraction: extraction() }),
    candidate("short", "A", { createdAt: old(age), extraction: extraction({ name: "Foo" }) }),
    candidate("analyst-no", "X", {
      status: "discarded",
      resolvedBy: "analyst",
      extraction: extraction({ name: "Sparrow" }),
    }),
    candidate("neg", "A", { createdAt: old(age), extraction: extraction({ name: "Sparrow" }) }),
  ];

  it("discards them at 7 days whatever the confidence, marked automatic, with the reason", async () => {
    const d = deps([], unresolvable(8));
    const rep = await autoTriage(d, { now: NOW, drain: true });
    for (const id of ["org", "none", "short", "neg"]) {
      expect(byId(d, id)).toMatchObject({
        status: "discarded",
        resolvedBy: "auto",
        agedOut: { reason: "not_a_system" },
      });
    }
    expect(rep.agedOut).toBe(4);
    expect(rep.agedOutBy.not_a_system).toBe(4);
  });

  it("leaves them until the seventh day", async () => {
    const d = deps([], unresolvable(6));
    const rep = await autoTriage(d, { now: NOW, drain: true });
    expect(rep.agedOut).toBe(0);
  });

  it("never touches, counts or revives an analyst's own discard", async () => {
    const d = deps([], unresolvable(40));
    const before = byId(d, "analyst-no");
    await autoTriage(d, { now: NOW, drain: true });
    expect(byId(d, "analyst-no")).toEqual(before);
    expect(byId(d, "analyst-no").agedOut).toBeUndefined();
    // Still the analyst's negative, and still the only thing that suppresses "Sparrow".
    expect(learnedNegativeKeys(d.candidates.list()).size).toBeGreaterThan(0);
  });

  it("still lets organisation-name discards teach a negative from three outlets", async () => {
    const d = deps(
      [],
      ["A", "B", "C"].map((o) =>
        candidate(o, o, { createdAt: old(8), extraction: extraction({ name: "Azov Brigade" }) }),
      ),
    );
    await autoTriage(d, { now: NOW, drain: true });
    expect(d.candidates.list().every((c) => c.status === "discarded")).toBe(true);
    expect(learnedNegativeKeys(d.candidates.list()).size).toBe(1);
  });
});

describe("queue drain: a new name nobody corroborated", () => {
  it("is set aside at 30 days as uncorroborated, not before", async () => {
    const d = deps(
      [],
      [
        candidate("young", "A", {
          createdAt: old(29),
          extraction: extraction({ name: "Scorpion" }),
        }),
        candidate("aged", "B", { createdAt: old(31), extraction: extraction({ name: "Falcon" }) }),
      ],
    );
    const rep = await autoTriage(d, { now: NOW, drain: true });
    expect(byId(d, "young").status).toBe("pending");
    expect(byId(d, "aged")).toMatchObject({
      status: "discarded",
      resolvedBy: "auto",
      agedOut: { reason: "uncorroborated" },
    });
    expect(rep.agedOutBy.uncorroborated).toBe(1);
  });

  it("is promoted, with the old report merged into it, when a second outlet reports the name later", async () => {
    const d = deps([], [candidate("first", "Alpha", { createdAt: old(31) })]);
    await autoTriage(d, { now: NOW, drain: true });
    expect(byId(d, "first").status).toBe("discarded");
    expect(d.drones.list()).toEqual([]);

    d.candidates.add(candidate("second", "Beta", { createdAt: iso(NOW - 1000) }));
    const rep = await autoTriage(d, { now: NOW, drain: true });
    expect(rep.corroborated).toBe(1);
    expect(d.drones.list().map((x) => x.name)).toEqual(["Vampire"]);
    const statuses = [byId(d, "first").status, byId(d, "second").status].sort();
    // One became the entry, the other was merged into it: neither is left discarded.
    expect(statuses).toEqual(["merged", "promoted"]);
    expect(byId(d, "first").resolvedBy).toBe("auto");
    expect(rep.decisions).toHaveLength(1);
    expect(rep.decisions![0]!.candidateIds!.sort()).toEqual(["first", "second"]);
  });

  it("merges the set-aside report into the entry the catalogue gained meanwhile", async () => {
    const d = deps([], [candidate("first", "Alpha", { createdAt: old(31) })]);
    await autoTriage(d, { now: NOW, drain: true });
    d.drones.upsert(drone("vampire", { name: "Vampire" }));
    d.candidates.add(candidate("second", "Beta"));
    await autoTriage(d, { now: NOW, drain: true });
    expect(d.drones.list()).toHaveLength(1);
    expect(byId(d, "first").status).toBe("merged");
    expect(byId(d, "second").status).toBe("merged");
  });

  it("does not revive a set-aside report when the drain is off", async () => {
    const d = deps([], [candidate("first", "Alpha", { createdAt: old(31) })]);
    await autoTriage(d, { now: NOW, drain: true });
    d.candidates.add(candidate("second", "Beta"));
    const rep = await autoTriage(d, { now: NOW, drain: false });
    expect(rep.corroborated).toBe(0);
    expect(byId(d, "first").status).toBe("discarded");
  });

  it("does not become a learned negative from three outlets, a month apart", async () => {
    // Each set aside in a run of its own, a month apart: three outlets, none of them a verdict.
    const setAside = (id: string, source: string) =>
      candidate(id, source, {
        status: "discarded",
        resolvedBy: "auto",
        agedOut: { at: iso(NOW - 30 * DAY), reason: "uncorroborated" },
      });
    const asideAll = [setAside("c0", "Alpha"), setAside("c1", "Beta"), setAside("c2", "Gamma")];
    expect(learnedNegativeKeys(asideAll).size).toBe(0);
    // So the name is still promotable: a fresh pair of outlets corroborates it.
    const fresh = deps([], [...asideAll, candidate("n1", "Delta"), candidate("n2", "Epsilon")]);
    const rep = await autoTriage(fresh, { now: NOW, drain: true });
    expect(rep.corroborated).toBe(1);
    expect(d_statuses(fresh)).toEqual(["merged", "merged", "merged", "merged", "promoted"]);
  });
});

describe("queue drain: a match the deep model could not settle", () => {
  const unsure: Adjudicator = async () => ({ same: true, confidence: 0.5 });
  const matched = (over: Partial<Candidate> = {}) =>
    candidate("a", "Rybar", {
      extraction: extraction({ name: "Lancet", matchId: "lancet-3" }),
      ...over,
    });

  it("is asked once more by the second model, which can merge it with the same bar", async () => {
    const d = deps([drone("lancet-3")], [matched()]);
    let second = 0;
    const rep = await autoTriage(d, {
      now: NOW,
      drain: true,
      adjudicate: unsure,
      adjudicateSecond: async () => (second++, { same: true, confidence: 0.9 }),
    });
    expect(second).toBe(1);
    expect(rep.secondMerged).toBe(1);
    expect(byId(d, "a")).toMatchObject({ status: "merged", resolvedBy: "auto" });
    expect(rep.decisions![0]).toMatchObject({ kind: "merged", by: "triage:adjudication" });
  });

  it("is asked the second time once, and a second 'not sure' leaves it pending", async () => {
    const d = deps([drone("lancet-3")], [matched()]);
    let second = 0;
    const opts = {
      now: NOW,
      drain: true,
      adjudicate: unsure,
      adjudicateSecond: async () => (second++, { same: true, confidence: 0.6 }),
    };
    await autoTriage(d, opts);
    await autoTriage(d, opts);
    expect(second).toBe(1);
    expect(byId(d, "a").status).toBe("pending");
    expect(byId(d, "a").adjudicatedSecondAt).toBeDefined();
  });

  it("is released as a new name on the second model's confident no", async () => {
    const d = deps([drone("lancet-3")], [matched()]);
    const rep = await autoTriage(d, {
      now: NOW,
      drain: true,
      adjudicate: unsure,
      adjudicateSecond: async () => ({ same: false, confidence: 0.95 }),
    });
    expect(rep.secondReleased).toBe(1);
    expect(byId(d, "a").extraction.matchId).toBeUndefined();
    expect(byId(d, "a").extraction.rationale).toContain("second model: not lancet-3");
  });

  it("is aged out at 30 days as unsettled once neither model settled it", async () => {
    const d = deps(
      [drone("lancet-3")],
      [matched({ createdAt: old(31), adjudicatedAt: old(20), adjudicatedSecondAt: old(20) })],
    );
    const rep = await autoTriage(d, { now: NOW, drain: true });
    expect(byId(d, "a")).toMatchObject({ status: "discarded", agedOut: { reason: "unsettled" } });
    expect(rep.agedOutBy.unsettled).toBe(1);
  });

  it("waits for the second asking while one may still happen, and does not wait when none is configured", async () => {
    const asked = matched({ createdAt: old(31), adjudicatedAt: old(20) });
    const waiting = deps([drone("lancet-3")], [asked]);
    await autoTriage(waiting, { now: NOW, drain: true });
    expect(byId(waiting, "a").status).toBe("pending");

    const none = deps([drone("lancet-3")], [asked]);
    const rep = await autoTriage(none, {
      now: NOW,
      drain: true,
      secondUnavailable: "no second model family configured",
    });
    expect(byId(none, "a").agedOut?.reason).toBe("unsettled");
    expect(rep.secondSkipped).toContain("no second model family");
    expect(triageSummary(rep)).toContain("no second asking");
  });

  it("stops at a provider outage on the second asking without marking it asked", async () => {
    const { ProviderOutageError } = await import("@/shared/contracts/ai");
    const d = deps([drone("lancet-3")], [matched({ adjudicatedAt: old(1) })]);
    const rep = await autoTriage(d, {
      now: NOW,
      drain: true,
      adjudicateSecond: async () => {
        throw new ProviderOutageError("All providers unavailable.");
      },
    });
    expect(rep.stopReason).toContain("unavailable");
    expect(byId(d, "a").adjudicatedSecondAt).toBeUndefined();
  });

  it("releases a match whose entry is gone, so it cannot hold up the adjudication list", async () => {
    const gone = Array.from({ length: 12 }, (_, i) =>
      candidate(`g${i}`, "A", {
        extraction: extraction({ name: `Ghost${i}x`, matchId: "removed" }),
      }),
    );
    const real = candidate("real", "A", {
      extraction: extraction({ name: "Lancet", matchId: "lancet-3" }),
    });
    const d = deps([drone("lancet-3")], [...gone, real]);
    let calls = 0;
    const rep = await autoTriage(d, {
      now: NOW,
      drain: true,
      adjudicate: async () => (calls++, { same: true, confidence: 0.9 }),
    });
    expect(rep.danglingReleased).toBe(12);
    expect(calls).toBe(1);
    expect(byId(d, "real").status).toBe("merged");
    expect(byId(d, "g0").extraction.matchId).toBeUndefined();
  });
});

describe("queue drain: a candidate no model reviewed", () => {
  const unreviewed = (id: string, over: Partial<Candidate> = {}) =>
    candidate(id, "A", {
      extraction: extraction({ name: `Mosquito${id}`, metadata: heuristic }),
      ...over,
    });

  function posts(
    state: Record<string, { handedBack: boolean; queued?: boolean; hasText?: boolean }>,
  ) {
    const handed: string[] = [];
    return {
      handed,
      access: {
        state: (id: string) => {
          const s = state[id];
          return s ? { hasText: true, queued: false, ...s } : undefined;
        },
        handBack: (id: string) => {
          handed.push(id);
          state[id] = { handedBack: true, queued: true };
        },
      },
    };
  }

  it("has its post handed back for analysis, once, at most the cap a run", async () => {
    const state = Object.fromEntries(["1", "2", "3"].map((n) => [`d${n}`, { handedBack: false }]));
    const p = posts(state);
    const d = deps(
      [],
      ["1", "2", "3"].map((n) => unreviewed(n, { dispatchId: `d${n}` })),
    );
    const rep = await autoTriage(d, { now: NOW, drain: true, posts: p.access, maxHandBacks: 2 });
    expect(rep.handedBack).toBe(2);
    expect(p.handed).toEqual(["d1", "d2"]);
    expect(byId(d, "1").reanalysisRequestedAt).toBeDefined();
    // The next run takes the third, and none of the first two again.
    const again = await autoTriage(d, { now: NOW, drain: true, posts: p.access, maxHandBacks: 2 });
    expect(again.handedBack).toBe(1);
    expect(p.handed).toEqual(["d1", "d2", "d3"]);
  });

  it("hands nothing back when no model is available to read the post", async () => {
    const d = deps([], [unreviewed("1", { dispatchId: "d1" })]);
    const rep = await autoTriage(d, {
      now: NOW,
      drain: true,
      posts: { state: () => ({ hasText: true, handedBack: false, queued: false }) },
    });
    expect(rep.handedBack).toBe(0);
  });

  it("is aged out at 30 days when it has no post, or its post was read again", async () => {
    const d = deps(
      [],
      [
        unreviewed("nopost", { createdAt: old(31) }),
        unreviewed("again", { createdAt: old(31), dispatchId: "d2" }),
        unreviewed("fresh", { createdAt: old(31), dispatchId: "d3" }),
        unreviewed("young", { createdAt: old(10) }),
      ],
    );
    const p = posts({ d2: { handedBack: true }, d3: { handedBack: false } });
    const rep = await autoTriage(d, { now: NOW, drain: true, posts: { state: p.access.state } });
    expect(byId(d, "nopost").agedOut?.reason).toBe("unreviewed");
    expect(byId(d, "again").agedOut?.reason).toBe("unreviewed");
    expect(byId(d, "fresh").status).toBe("pending");
    expect(byId(d, "young").status).toBe("pending");
    expect(rep.agedOutBy.unreviewed).toBe(2);
  });
});

describe("queue drain: reference corroboration", () => {
  const missing = (over: Partial<MissingSystem> = {}): MissingSystem => ({
    name: "Vampire",
    labels: { en: "Vampire" },
    qid: "Q4242",
    origin: "UA",
    class: "UAV",
    outcome: "never_seen",
    ...over,
  });

  it("promotes a name a reference lists as missing on one outlet, with the Wikidata id", async () => {
    const d = deps([], [candidate("a", "Alpha")]);
    const rep = await autoTriage(d, { now: NOW, drain: true, reference: [missing()] });
    expect(rep.referencePromoted).toBe(1);
    expect(rep.corroborated).toBe(0);
    expect(byId(d, "a")).toMatchObject({ status: "promoted", resolvedBy: "auto" });
    expect(d.drones.list()[0]!.reference?.wikidataId).toBe("Q4242");
    expect(rep.decisions![0]).toMatchObject({ kind: "promoted", by: "triage:reference" });
  });

  it("matches across scripts, by the same phonetic key recall uses", async () => {
    const d = deps([], [candidate("a", "Alpha", { extraction: extraction({ name: "Вампир" }) })]);
    const rep = await autoTriage(d, { now: NOW, drain: true, reference: [missing()] });
    expect(rep.referencePromoted).toBe(1);
  });

  it("refuses a numbered sibling of the missing system", async () => {
    const d = deps(
      [],
      [candidate("a", "Alpha", { extraction: extraction({ name: "Shahed-131" }) })],
    );
    const rep = await autoTriage(d, {
      now: NOW,
      drain: true,
      reference: [missing({ name: "Shahed-136", labels: { en: "Shahed-136" }, qid: "Q9" })],
    });
    expect(rep.referencePromoted).toBe(0);
    expect(byId(d, "a").status).toBe("pending");
  });

  it("does nothing without a missing list, and never for a name that is no system", async () => {
    const d = deps([], [candidate("a", "Alpha")]);
    expect((await autoTriage(d, { now: NOW, drain: true })).referencePromoted).toBe(0);
    expect((await autoTriage(d, { now: NOW, drain: true, reference: [] })).referencePromoted).toBe(
      0,
    );
    expect(byId(d, "a").status).toBe("pending");

    const org = deps(
      [],
      [candidate("o", "Alpha", { extraction: extraction({ name: "Azov Brigade" }) })],
    );
    const rep = await autoTriage(org, {
      now: NOW,
      drain: true,
      reference: [missing({ name: "Azov Brigade", labels: { en: "Azov Brigade" } })],
    });
    expect(rep.referencePromoted).toBe(0);
  });

  it("needs a model to have reviewed the report: a heuristic-only one is not promoted", async () => {
    const d = deps(
      [],
      [
        candidate("a", "Alpha", {
          extraction: extraction({ name: "Vampire", metadata: heuristic }),
        }),
      ],
    );
    const rep = await autoTriage(d, { now: NOW, drain: true, reference: [missing()] });
    expect(rep.referencePromoted).toBe(0);
  });
});

describe("queue drain: the report", () => {
  it("says how many each rule resolved, and nothing when none did", async () => {
    const d = deps(
      [],
      [
        candidate("org", "A", {
          createdAt: old(9),
          extraction: extraction({ name: "Azov Brigade" }),
        }),
      ],
    );
    const rep = await autoTriage(d, { now: NOW, drain: true });
    expect(triageSummary(rep)).toBe("triage: 1 aged out (not a system name)");
    expect(triageSummary(await autoTriage(deps([], []), { now: NOW, drain: true }))).toBe("");
  });

  it("keeps the two ages the rules are built on", () => {
    expect(AGE_OUT_MS).toBe(7 * DAY);
    expect(LONG_AGE_OUT_MS).toBe(30 * DAY);
  });
});
