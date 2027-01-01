import { describe, expect, it } from "vitest";
import { MISSES_TO_RESTART, logLine } from "../../scripts/healthcheck.mjs";
import type { Candidate, Drone } from "@/entities/drone/types";
import { outletAccuracy, accuracySteps } from "@/entities/source/outlet-accuracy";
import type { DroneRepository, ProcurementRepository } from "@/shared/contracts/repository";
import { atOnce, inSteps } from "@/shared/infra/event-loop";
import { autoTriage } from "@/shared/infra/ingest/auto-triage";
import { repairCatalog, repairSteps } from "@/shared/infra/ingest/repair-catalog";

/**
 * sources:sync runs in the web server's process. On 2027-01-01 its steps over the whole catalogue held
 * the server for up to 15 s at a time, /health went unanswered three times in a row, and the
 * healthcheck killed the server with the sync in it.
 */

const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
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
});

/** An entry the repair changes: a deal figure among its specs. */
const withDeal = (id: string) =>
  drone(id, {
    specs: [
      {
        key: "contract_value",
        label: "Contract value",
        discoveredBy: "ai",
        claims: [
          {
            value: "$218 million",
            source: "src",
            sourceId: `post-${id}`,
            date: "2026-10-01",
            evidence: "$218 million",
          },
        ],
      },
    ],
  });

function repo(entries: Drone[]) {
  let drones = entries;
  let lists = 0;
  return {
    lists: () => lists,
    stored: () => drones,
    replace: (d: Drone) => (drones = drones.map((x) => (x.id === d.id ? d : x))),
    drones: {
      list: () => (lists++, drones),
      get: (id: string) => drones.find((d) => d.id === id),
      search: () => drones,
      remove: () => {},
      upsert: (d: Drone) => (drones = drones.map((x) => (x.id === d.id ? d : x))),
    } as unknown as DroneRepository,
  };
}
const deals = (): ProcurementRepository => ({ list: () => [], add: () => {}, update: () => {} });

describe("steps", () => {
  function* count(n: number, each: () => void = () => {}): Generator<void, number> {
    for (let i = 0; i < n; i++) {
      each();
      yield;
    }
    return n;
  }

  it("lets a timer run between steps, and gives the calculation's answer", async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    try {
      expect(await inSteps(count(20))).toBe(20);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(0);
  });

  it("with a time limit pauses only when it has passed", async () => {
    let timerRan = false;
    setTimeout(() => (timerRan = true), 0);
    await inSteps(count(50), 60_000);
    expect(timerRan).toBe(false);

    const busy = () => {
      const until = performance.now() + 3;
      while (performance.now() < until);
    };
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    try {
      await inSteps(count(20, busy), 5);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(1);
  });
});

describe("the sync's steps over the whole catalogue", () => {
  it("looks a queued match up once, not once per entry of the catalogue", async () => {
    const r = repo(
      Array.from({ length: 300 }, (_, i) => drone(`d${i}`, i ? {} : { mergedInto: "d1" })),
    );
    const queue = Array.from({ length: 10 }, (_, i): Candidate => ({
      id: `c${i}`,
      raw: "report",
      source: `Outlet ${i} · https://example.com/${i}`,
      createdAt: new Date().toISOString(),
      tier: 2,
      status: "pending",
      extraction: {
        name: `Name ${i}`,
        matchId: "d299",
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        confidence: 0.6,
        rationale: "",
      } as unknown as Candidate["extraction"],
    }));
    const candidates = { list: () => queue, add: () => {}, update: () => {}, remove: () => {} };
    const report = await autoTriage({ drones: r.drones, candidates } as never, { drain: true });
    expect(report.danglingReleased).toBe(0);
    // It was 3,000 for the ten matches alone.
    expect(r.lists()).toBeLessThan(100);
  });

  it("the repair pauses once per entry, before it writes anything, and does the same work", () => {
    const entries = () => Array.from({ length: 12 }, (_, i) => withDeal(`d${i}`));
    const now = Date.parse("2027-01-01T00:00:00.000Z");
    const whole = repo(entries());
    const expected = repairCatalog(whole.drones, deals(), { now });
    expect(expected.drones).toBe(12);

    const cut = repo(entries());
    const steps = repairSteps(cut.drones, deals(), { now });
    let pauses = 0;
    let step = steps.next();
    for (; !step.done; step = steps.next()) {
      pauses++;
      expect(cut.stored().every((d) => d.specs.length)).toBe(true);
    }
    expect(pauses).toBe(12);
    expect(step.value.drones).toBe(expected.drones);
    expect(cut.stored()).toEqual(whole.stored());
  });

  it("the repair keeps what another writer stored on an entry during a pause", () => {
    const r = repo([withDeal("first"), withDeal("second")]);
    const steps = repairSteps(r.drones, deals());
    steps.next();
    r.replace({ ...r.stored()[1]!, aliases: ["Written meanwhile"] });
    atOnce(steps);
    expect(r.stored()[1]!.aliases).toEqual(["Written meanwhile"]);
    expect(r.stored()[1]!.specs).toEqual([]);
  });

  it("the entries over a run's limit are not worked out again after the last pause", () => {
    let reads = 0;
    const counted = (d: Drone): Drone =>
      Object.defineProperty({ ...d }, "specs", {
        enumerable: true,
        get: () => (reads++, d.specs),
      });
    const r = repo(Array.from({ length: 40 }, (_, i) => counted(withDeal(`d${i}`))));
    const steps = repairSteps(r.drones, deals(), { maxEntries: 1 });
    for (let i = 0; i < 40; i++) steps.next();
    const looking = reads;
    const report = atOnce(steps);
    expect([report.drones, report.deferred]).toEqual([1, 39]);
    expect(reads - looking).toBeLessThan(looking / 2);
  });

  it("an operator stored during a pause is not judged by the reports from before it", () => {
    const report = {
      id: "c1",
      raw: "The drone struck targets in Ukraine.",
      source: "Outlet",
      createdAt: "2026-10-01T00:00:00.000Z",
      tier: 2,
      status: "merged",
      resolvedInto: "v",
      extraction: {
        name: "v",
        country: "UA",
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        confidence: 0.9,
        rationale: "",
      },
    } as unknown as Candidate;
    const candidates = { list: () => [report] };
    const operators = (during: boolean) => {
      const given = drone("v", { operators: ["UA"] });
      const r = repo([during ? drone("v") : given]);
      const steps = repairSteps(r.drones, deals(), { candidates });
      steps.next();
      if (during) r.replace(given);
      const report = atOnce(steps);
      return { stored: r.stored()[0]!.operators, removed: report.removed.operators.length };
    };
    // Judged by that report alone the operator is a guess, and goes.
    expect(operators(false)).toEqual({ stored: [], removed: 1 });
    expect(operators(true)).toEqual({ stored: ["UA"], removed: 0 });
  });

  it("outlet accuracy stops once per entry and gives the same tally", () => {
    const entries = [withDeal("a"), withDeal("b"), drone("c", { mergedInto: "a" })];
    const steps = accuracySteps(entries);
    let pauses = 0;
    let step = steps.next();
    for (; !step.done; step = steps.next()) pauses++;
    expect(pauses).toBe(3);
    expect(step.value).toEqual(outletAccuracy(entries));
  });
});

describe("the healthcheck's line in the server's log", () => {
  const old = { pid: 7, ageMs: 3_600_000 };

  it("says how many answers were missed, and when the server is killed", () => {
    expect(logLine({ misses: 1, kill: false }, old)).toContain(
      `1 in a row, ${MISSES_TO_RESTART} restarts the server`,
    );
    expect(logLine({ misses: 0, kill: true }, old)).toContain("killing the server (pid 7)");
  });

  it("does not threaten a server that is too young to be restarted", () => {
    expect(logLine({ misses: 4, kill: false }, { pid: 7, ageMs: 1000 })).toContain("too young");
  });
});
