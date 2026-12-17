import { describe, expect, it } from "vitest";
import { repairCategories } from "@/entities/drone/category-repair";
import { isWeaponCount } from "@/entities/drone/payload-kind";
import type { Drone, PayloadObservation } from "@/entities/drone/types";
import type { DroneRepository } from "@/shared/contracts/repository";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import { restorePayload } from "@/shared/infra/catalog/repair-restore";
import { repairLedgerEntry, type CatalogRepairReport } from "@/shared/infra/ingest/repair-catalog";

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
    counterpartsRemoved: 2,
    removed: {
      counterparts: [{ droneId: "geran", name: "Geran", ids: ["geran-2", "geran-3"] }],
      payloads: [{ droneId: "s-400", name: "S-400", observations: [count] }],
    },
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
