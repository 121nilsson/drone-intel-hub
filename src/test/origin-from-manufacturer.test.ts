import { describe, expect, it } from "vitest";
import { catalogInvariants } from "@/entities/drone/catalog-invariants";
import { catalogueView } from "@/entities/drone/identity-group";
import { organisationIndex } from "@/entities/drone/organisation-country";
import {
  manufacturerFillAllowed,
  manufacturerFillHolds,
  manufacturerOrigin,
  originFillReason,
  withdrawOriginFill,
} from "@/entities/drone/origin-audit";
import { repairDrone } from "@/entities/drone/repair";
import type { Drone, OriginReview } from "@/entities/drone/types";
import type { DroneRepository } from "@/shared/contracts/repository";
import { repairCatalog } from "@/shared/infra/ingest/repair-catalog";

const AT = "2026-12-01T00:00:00.000Z";
const LATER = "2026-12-02T00:00:00.000Z";
const claim = (country: string, i: number) => ({
  country,
  source: `s${i}`,
  candidateId: `c${i}`,
  at: AT,
});
const drone = (id: string, origin: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id.toUpperCase(),
  aliases: [],
  domain: "Air",
  origin,
  manufacturer: "Acme Defence",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: AT,
  updatedAt: AT,
  ...over,
});
const peers = (n = 3, origin = "US") => Array.from({ length: n }, (_, i) => drone(`p${i}`, origin));
const ask = (d: Drone, all: Drone[]) => manufacturerOrigin(d, organisationIndex([...all, d]));

describe("an unknown origin read from the manufacturer", () => {
  const target = drone("t", "??");

  it("fills when the maker's other systems, three with an origin of their own, share one country", () => {
    expect(ask(target, peers())).toMatchObject({
      country: "US",
      manufacturer: "Acme Defence",
      of: 3,
    });
  });

  it("does not fill on two systems, or when they split", () => {
    expect(ask(target, peers(2))).toBeUndefined();
    expect(ask(target, [...peers(3), drone("x", "GB"), drone("y", "GB")])).toBeUndefined();
  });

  it("does not fill when any report gives the entry a country", () => {
    expect(ask(drone("t", "??", { originClaims: [claim("DE", 0)] }), peers())).toBeUndefined();
  });

  it("does not fill an entry whose origin is known, decided by an analyst, or merged away", () => {
    expect(ask(drone("t", "FR"), peers())).toBeUndefined();
    const review: OriginReview = { origin: "??", turnedDown: [], at: AT, by: "analyst" };
    expect(ask(drone("t", "??", { originReview: review }), peers())).toBeUndefined();
    expect(ask(drone("t", "??", { mergedInto: "p0" }), peers())).toBeUndefined();
  });

  it("does not fill an entry with no single manufacturer", () => {
    expect(
      ask(drone("t", "??", { manufacturer: "Acme Defence / Other" }), peers()),
    ).toBeUndefined();
    expect(ask(drone("t", "??", { manufacturer: "Unknown" }), peers())).toBeUndefined();
  });

  it("never rests on another entry whose own origin was read from a manufacturer (no chains)", () => {
    const derived = (i: number) =>
      drone(`d${i}`, "US", {
        originAuto: {
          at: AT,
          previous: "??",
          origin: "US",
          reports: 0,
          sources: [],
          basis: { manufacturer: "Acme Defence", systems: [], of: 3 },
        },
      });
    expect(ask(target, [...peers(2), derived(0), derived(1), derived(2)])).toBeUndefined();
  });

  it("is applied by the repair with a marker that names the maker and the systems", () => {
    const fill = ask(target, peers())!;
    const r = repairDrone(target, undefined, AT, true, fill);
    expect(r.drone.origin).toBe("US");
    expect(r.drone.originAuto).toMatchObject({
      previous: "??",
      origin: "US",
      reports: 0,
      basis: { manufacturer: "Acme Defence", of: 3 },
    });
    expect(originFillReason("T", r.drone.originAuto!)).toContain("Acme Defence");
    expect(originFillReason("T", r.drone.originAuto!)).toContain("P0");
  });

  it("leaves a fill alone when the cap is spent", () => {
    const fill = ask(target, peers())!;
    expect(repairDrone(target, undefined, AT, false, fill).drone.origin).toBe("??");
  });

  it("is replaced by a report-based fill as soon as two reports agree", () => {
    const fill = ask(target, peers())!;
    const filled = repairDrone(target, undefined, AT, true, fill).drone;
    const reported = { ...filled, originClaims: [claim("GB", 0), claim("GB", 1)] };
    const r = repairDrone(reported, undefined, LATER, true);
    expect(r.drone.origin).toBe("GB");
    expect(r.drone.originAuto).toMatchObject({ previous: "??", origin: "GB", reports: 2 });
    expect(r.drone.originAuto?.basis).toBeUndefined();
    // Reports that agree with the maker confirm it as a report-based fill.
    const same = { ...filled, originClaims: [claim("US", 0), claim("US", 1)] };
    const c = repairDrone(same, undefined, LATER, true).drone;
    expect(c.originAuto).toMatchObject({ previous: "??", origin: "US", reports: 2 });
    expect(c.originAuto?.basis).toBeUndefined();
  });

  it("is withdrawn when its basis is gone, and not refilled on the same evidence", () => {
    const fill = ask(target, peers())!;
    const filled = repairDrone(target, undefined, AT, true, fill).drone;
    const index = (all: Drone[]) => organisationIndex([...all, filled]);
    expect(manufacturerFillHolds(filled, index(peers()))).toBe(true);
    expect(manufacturerFillHolds(filled, index(peers(2)))).toBe(false);
    expect(
      manufacturerFillHolds({ ...filled, originClaims: [claim("DE", 0)] }, index(peers())),
    ).toBe(false);
    const v = catalogInvariants([...peers(2), filled], catalogueView([...peers(2), filled]));
    expect(v.find((x) => x.owner?.kind === "origin")).toMatchObject({ owner: { droneId: "t" } });
    const back = withdrawOriginFill(filled, "basis gone", LATER)!;
    expect(back.origin).toBe("??");
    expect(manufacturerFillAllowed(back, fill, LATER)).toBe(false);
  });

  it("is never applied over an analyst's origin, and the analyst's wins over an existing marker", () => {
    const review: OriginReview = { origin: "FR", turnedDown: [], at: AT, by: "analyst" };
    expect(ask(drone("t", "FR", { originReview: review }), peers())).toBeUndefined();
    const fill = ask(target, peers())!;
    const filled = repairDrone(target, undefined, AT, true, fill).drone;
    expect(
      manufacturerFillHolds({ ...filled, originReview: review }, organisationIndex(peers(1))),
    ).toBe(true);
    expect(withdrawOriginFill({ ...filled, originReview: review }, "x", LATER)).toBeUndefined();
  });

  it("respects the per-run cap in the catalogue repair", () => {
    const all = [...peers(), drone("t1", "??"), drone("t2", "??")];
    let stored = all;
    const repo = {
      list: () => stored,
      get: (id: string) => stored.find((d) => d.id === id),
      upsert: (d: Drone) => {
        stored = stored.map((x) => (x.id === d.id ? d : x));
      },
    } as unknown as DroneRepository;
    const procs = { list: () => [], add: () => {}, update: () => {} };
    const r = repairCatalog(repo, procs, { now: Date.parse(AT), maxOriginFills: 1 });
    expect(r.originFills).toHaveLength(1);
    expect(r.originFills[0]!.auto.basis?.manufacturer).toBe("Acme Defence");
    expect(stored.filter((d) => d.origin === "??")).toHaveLength(1);
    // The second one fills next run, from the three peers and not from the entry filled before it.
    const r2 = repairCatalog(repo, procs, { now: Date.parse(AT) + 1000, maxOriginFills: 1 });
    expect(r2.originFills).toHaveLength(1);
  });
});
