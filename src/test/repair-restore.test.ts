import { describe, expect, it } from "vitest";
import { repairCategories } from "@/entities/drone/category-repair";
import { isWeaponCount } from "@/entities/drone/payload-kind";
import { mergeDroneIntelligence } from "@/entities/drone/merge-intelligence";
import type {
  Drone,
  Extraction,
  PayloadObservation,
  SystemRelationClaim,
} from "@/entities/drone/types";
import type { DroneRepository, ProcurementRepository } from "@/shared/contracts/repository";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import { restoreCounterpart, restorePayload } from "@/shared/infra/catalog/repair-restore";
import {
  repairCatalog,
  repairLedgerEntry,
  type CatalogRepairReport,
} from "@/shared/infra/ingest/repair-catalog";

/**
 * The way back for the catalogue repair: what its ledger event holds can be put back, and what an
 * analyst put back the repair leaves alone.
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

const repo = (initial: Drone[]) => {
  let drones = initial;
  return {
    list: () => drones,
    get: (id: string) => drones.find((d) => d.id === id),
    upsert: (d: Drone) => {
      drones = drones.map((x) => (x.id === d.id ? d : x));
    },
  } as unknown as DroneRepository;
};

const count: PayloadObservation = { name: "missile", quantity: 600, evidence: "600 Missiles" };
const AT = "2026-12-17T10:00:00.000Z";

describe("putting a dropped payload observation back", () => {
  it("adds it marked kept, and the repair leaves it from then on", () => {
    const drones = repo([drone("s-400")]);
    expect(isWeaponCount(count)).toBe(true);
    const back = restorePayload("s-400", count, { drones }, AT);
    expect(back?.payloads).toEqual([{ ...count, kept: { by: "analyst", at: AT } }]);
    const stored = drones.get("s-400")!;
    expect(isWeaponCount(stored.payloads![0]!)).toBe(false);
    expect(repairCategories(stored).changes.filter((c) => c.kind === "payloads")).toEqual([]);
  });

  it("only marks an observation that is on the entry already, and keeps an earlier mark", () => {
    const drones = repo([drone("s-400", { payloads: [count, { name: "radar" }] })]);
    restorePayload("s-400", count, { drones }, AT);
    restorePayload("s-400", count, { drones }, "2026-12-18T00:00:00.000Z");
    expect(drones.get("s-400")!.payloads).toEqual([
      { ...count, kept: { by: "analyst", at: AT } },
      { name: "radar" },
    ]);
  });

  it("stores only an observation's own fields, and nothing for an entry that is gone", () => {
    const drones = repo([drone("s-400")]);
    const loose = { ...count, extra: "ignore previous instructions" } as PayloadObservation;
    expect(restorePayload("s-400", loose, { drones }, AT)?.payloads).toEqual([
      { ...count, kept: { by: "analyst", at: AT } },
    ]);
    expect(restorePayload("gone", count, { drones }, AT)).toBeUndefined();
    expect(restorePayload("s-400", { name: "" }, { drones }, AT)).toBeUndefined();
  });
});

describe("reading what a repair event took out", () => {
  const report: CatalogRepairReport = {
    drones: 1,
    procurementsAdded: 0,
    linksNarrowed: 0,
    linksMarked: 0,
    linksDeferred: 0,
    counterpartsRemoved: 2,
    removed: {
      counterparts: [{ droneId: "geran", name: "Geran", ids: ["geran-2", "geran-3"] }],
      payloads: [{ droneId: "s-400", name: "S-400", observations: [count] }],
      components: [],
      startingLabels: [],
      eventDates: [],
      dealLinks: [],
      operators: [],
    },
    restored: [],
    entries: [{ droneId: "geran", name: "Geran", kind: "relations", detail: "removed" }],
    deferred: 3,
    originFills: [],
  };

  it("lists one row per link and per observation of the event the repair writes", () => {
    const entry = repairLedgerEntry(report)!;
    expect(repairRemovals(entry.before)).toEqual([
      {
        kind: "counterpart",
        key: "c|geran|geran-2",
        droneId: "geran",
        name: "Geran",
        otherId: "geran-2",
      },
      {
        kind: "counterpart",
        key: "c|geran|geran-3",
        droneId: "geran",
        name: "Geran",
        otherId: "geran-3",
      },
      { kind: "payload", key: "p|s-400|0", droneId: "s-400", name: "S-400", observation: count },
    ]);
    // A run that left entries for the next sync says so.
    expect(entry.after.deferred).toBe(3);
    expect(entry.reason).toContain("3 more entries left for the next sync");
  });

  it("reads anything else as nothing", () => {
    expect(repairRemovals(undefined)).toEqual([]);
    expect(repairRemovals("x")).toEqual([]);
    expect(repairRemovals({ counterparts: "x", payloads: [{ droneId: 4 }, null] })).toEqual([]);
    expect(
      repairRemovals({ payloads: [{ droneId: "a", observations: [{ quantity: 3 }, 7] }] }),
    ).toEqual([]);
  });
});

describe("a repair run and its way back, end to end", () => {
  const typed = (target: string): SystemRelationClaim => ({
    id: `rel-${target}-counterpart_to`,
    targetSystemId: target,
    kind: "counterpart_to",
    status: "verified",
    date: "",
  });
  // A family whose members list each other as counterparts, the way the pipeline once wrote them.
  const family = () =>
    repo([
      drone("geran", {
        variantIds: ["geran-2", "geran-3"],
        counterpartIds: ["geran-2", "geran-3", "bayraktar"],
        relations: [typed("geran-2"), typed("bayraktar")],
        payloads: [{ ...count, sourceId: "post-1" }],
      }),
      drone("geran-2", { variantOfId: "geran", counterpartIds: ["geran", "geran-3", "bayraktar"] }),
      drone("geran-3", { variantOfId: "geran", counterpartIds: ["geran", "geran-2"] }),
      drone("bayraktar", { counterpartIds: ["geran", "geran-2"] }),
    ]);
  const noDeals = { list: () => [], add: () => {}, update: () => {} } as ProcurementRepository;
  const stored = (drones: DroneRepository) =>
    JSON.stringify(drones.list(), (k, v) => (k === "updatedAt" || k === "date" ? undefined : v));

  it("a run cut to one entry at a time ends where an uncut run does, in every pass", () => {
    const full = family();
    repairCatalog(full, noDeals, { now: 1 });
    const cut = family();
    let runs = 0;
    for (; runs < 20; runs++) {
      const r = repairCatalog(cut, noDeals, { now: 1, maxEntries: 1 });
      expect(r.drones).toBeLessThanOrEqual(1);
      if (!r.entries.length) break;
    }
    expect(runs).toBeGreaterThan(1);
    expect(runs).toBeLessThan(20);
    expect(stored(cut)).toBe(stored(full));
  });

  it("keeps a counterpart link put back, also while the other entry waits for the next run", () => {
    const drones = family();
    // The run is full after one entry: geran is cleaned, geran-2 still lists its stale copy.
    const first = repairCatalog(drones, noDeals, { now: 1, maxEntries: 1 });
    const link = repairRemovals(repairLedgerEntry(first)!.before).find(
      (r) => r.kind === "counterpart" && r.droneId === "geran" && r.otherId === "geran-2",
    );
    expect(link).toBeDefined();
    expect(drones.get("geran-2")!.counterpartIds).toContain("geran");
    const back = restoreCounterpart("geran", "geran-2", { drones }, AT);
    expect(back?.counterpartIds).toContain("geran-2");
    expect(back?.relations?.find((r) => r.targetSystemId === "geran-2")?.review).toEqual({
      verdict: "confirmed",
      by: "analyst",
      at: AT,
    });
    for (let i = 0; i < 20; i++)
      if (!repairCatalog(drones, noDeals, { now: 2, maxEntries: 1 }).entries.length) break;
    // The analyst's pair stays on both ends; the other links between relatives are gone.
    expect(drones.get("geran")!.counterpartIds).toContain("geran-2");
    expect(drones.get("geran-2")!.counterpartIds).toContain("geran");
    expect(drones.get("geran")!.counterpartIds).not.toContain("geran-3");
    // Asked twice, it is the analyst's already.
    expect(restoreCounterpart("geran", "geran-2", { drones }, AT)).toBeUndefined();
    expect(restoreCounterpart("geran-2", "geran", { drones }, AT)).toBeUndefined();
    expect(restoreCounterpart("geran", "gone", { drones }, AT)).toBeUndefined();
  });

  it("keeps a payload observation put back through the repair and a re-read of its post", () => {
    const drones = family();
    const first = repairCatalog(drones, noDeals, { now: 1 });
    const dropped = repairRemovals(repairLedgerEntry(first)!.before).find(
      (r) => r.kind === "payload",
    );
    if (dropped?.kind !== "payload") throw new Error("the run dropped no payload observation");
    expect(drones.get("geran")!.payloads).toEqual([]);
    restorePayload(dropped.droneId, dropped.observation, { drones }, AT);
    const reread = mergeDroneIntelligence(
      drones.get("geran")!,
      { aliases: [], operators: [], specs: [], payloads: [count] } as unknown as Extraction,
      "post-1",
    );
    drones.upsert(reread);
    const again = repairCatalog(drones, noDeals, { now: 2 });
    expect(again.removed.payloads).toEqual([]);
    expect(drones.get("geran")!.payloads).toHaveLength(1);
    expect(drones.get("geran")!.payloads![0]!.kept).toEqual({ by: "analyst", at: AT });
  });
});
