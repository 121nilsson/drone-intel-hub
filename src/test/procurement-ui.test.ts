import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { Procurement } from "@/entities/procurement/types";
import { byNewestContract, contractsForDrone } from "@/entities/procurement/match";
import { procurementDay, procurementSystemRefs } from "@/entities/procurement/presentation";
import { buyerKey } from "@/entities/procurement/buyer-key";
import { deals } from "@/entities/procurement/deals";
import {
  buyerNames,
  fromProcurementSearchParams,
  matchesDeal,
  parseProcurementSearchParams,
  procurementFacets,
  toProcurementSearchParams,
} from "@/features/procurement/procurement-state";

const contract = (over: Partial<Procurement> = {}): Procurement => ({
  id: "p1",
  company: "Rheinmetall",
  country: "DE",
  amount: "€100M",
  currency: "EUR",
  customer: "German MoD",
  program: "Future Soldier",
  product: "Recon drones",
  announcedAt: "2026-09-01T00:00:00.000Z",
  source: "Defense News",
  sourceUrl: "https://example.test/deal",
  systemIds: ["luna-ng"],
  systemNames: ["Luna NG"],
  notes: "Framework contract",
  createdAt: "2026-09-02T00:00:00.000Z",
  ...over,
});

const drone = (over: Partial<Drone> = {}): Drone => ({
  id: "luna-ng",
  name: "Luna NG",
  aliases: ["LUNA"],
  domain: "Air",
  origin: "DE",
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

describe("procurement search state", () => {
  it("validates URL params and round-trips only non-default values", () => {
    const parsed = parseProcurementSearchParams({
      q: "luna",
      country: "DE, FR,DE",
      currency: "EUR",
      buyer: "German MoD",
      system: "luna-ng",
      unknown: "drop me",
    });
    expect(parsed).toEqual({
      q: "luna",
      country: "DE,FR",
      currency: "EUR",
      buyer: "German MoD",
      system: "luna-ng",
    });
    expect(toProcurementSearchParams(fromProcurementSearchParams(parsed))).toEqual(parsed);
    expect(toProcurementSearchParams(fromProcurementSearchParams({}))).toEqual({});
  });

  it("keeps old links working: production figures, and a buyer written as its name", () => {
    expect(parseProcurementSearchParams({ production: 1 })).toEqual({ type: "other" });
    expect(parseProcurementSearchParams({ type: "contract" })).toEqual({});
    expect(parseProcurementSearchParams({ type: "bribe", from: "7", status: "maybe" })).toEqual({});
    const state = fromProcurementSearchParams({ buyer: "German MoD" });
    expect(matchesDeal(deals([contract()])[0]!, state)).toBe(true);
  });

  it("derives sorted facets and filters by every facet", () => {
    const all = deals([
      contract(),
      contract({
        id: "p2",
        company: "Anduril",
        country: "US",
        amount: "$2 billion",
        currency: "USD",
        customer: "U.S. Navy",
        announcedAt: "2025-03-01T10:00:00.000Z",
        systemIds: ["ghost-x"],
        systemNames: ["Ghost X"],
        notes: "Contract value: The Navy signed a $2 billion contract",
      }),
    ]);
    const navy = buyerKey("US Navy");
    const facets = procurementFacets(all);
    expect(facets.countries.sort()).toEqual(["DE", "US"]);
    expect(facets.currencies.sort()).toEqual(["EUR", "USD"]);
    expect(facets.buyers).toContain(navy);
    expect(facets.years).toEqual(["2026", "2025"]);
    expect(buyerNames(all).get(navy)).toBe("U.S. Navy");
    const found = (params: Record<string, string>) =>
      all
        .filter((d) => matchesDeal(d, fromProcurementSearchParams(params)))
        .map((d) => d.contract.id);
    expect(found({ country: "US" })).toEqual(["p2"]);
    // The search reads the country the row shows, not the stored one.
    const shown = { country: () => "ZW", reportedAt: () => undefined };
    const bySearch = (q: string) => matchesDeal(all[0]!, fromProcurementSearchParams({ q }), shown);
    expect([bySearch("zw"), bySearch("qq")]).toEqual([true, false]);
    expect(found({ currency: "EUR" })).toEqual(["p1"]);
    expect(found({ buyer: navy })).toEqual(["p2"]);
    expect(found({ system: "ghost-x" })).toEqual(["p2"]);
    expect(found({ year: "2025" })).toEqual(["p2"]);
    expect(found({ from: "1000000000" })).toEqual(["p2"]);
    expect(found({ status: "signed" })).toEqual(["p2"]);
    expect(found({ q: "framework" })).toEqual(["p1"]);
  });
});

describe("procurement presentation", () => {
  it("links a contract to a system by id, name or alias and nothing fuzzy", () => {
    const rows = [
      contract(),
      contract({ id: "p2", systemIds: [], systemNames: ["LUNA"], product: "LUNA" }),
      contract({ id: "p3", systemIds: [], systemNames: ["Luna NG"], product: "Other" }),
      contract({
        id: "p4",
        systemIds: [],
        systemNames: [],
        product: "FPV drones",
      }),
    ];
    expect(contractsForDrone(rows, drone()).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("resolves stored names to catalog links and keeps unresolved names", () => {
    const rows = procurementSystemRefs(
      contract({ systemNames: ["Luna NG", "Ghost X"], systemIds: ["luna-ng", "missing"] }),
      [drone()],
    );
    expect(rows).toEqual([{ id: "luna-ng", name: "Luna NG" }, { name: "Ghost X" }]);
  });

  it("uses the announcement date for display and newest-first ordering", () => {
    const old = contract({ id: "old", announcedAt: "2026-01-01T00:00:00.000Z" });
    const recent = contract({ id: "recent", announcedAt: "2026-10-01T00:00:00.000Z" });
    expect(procurementDay(recent)).toBe("2026-10-01");
    expect([old, recent].sort(byNewestContract).map((p) => p.id)).toEqual(["recent", "old"]);
  });
});
