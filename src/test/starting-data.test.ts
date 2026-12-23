import { describe, expect, it } from "vitest";
import { detectCorrection } from "@/entities/drone/auto-correction";
import { reviewClaim } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { groundAgainst } from "@/entities/drone/contradiction-grounds";
import { headlineFigure } from "@/entities/drone/headline-figure";
import { repairDrone } from "@/entities/drone/repair";
import { SEED_DRONES } from "@/entities/drone/seed";
import { STARTING_SOURCE } from "@/entities/drone/starting-data";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import {
  explainFigureSources,
  independentSourceCount,
} from "@/entities/drone/verification-sources";
import { outletAccuracy } from "@/entities/source/outlet-accuracy";
import { noPostOrigin } from "@/features/dossier/provenance-labels";
import { repairRemovals } from "@/features/autonomy/repair-removals";
import { buildBriefing } from "@/features/briefing/briefing-data";
import { weekFigures } from "@/features/briefing/week-figures";
import type { DroneRepository, ProcurementRepository } from "@/shared/contracts/repository";
import { restoreStartingLabels } from "@/shared/infra/catalog/repair-restore";
import { repairCatalog, repairLedgerEntry } from "@/shared/infra/ingest/repair-catalog";

/**
 * Starting data has no report behind it: it names no outlet and no date, it is no source, and it
 * speaks for a figure only while no report does.
 */

const AT = "2026-12-22T02:00:00.000Z";

const claim = (value: number, source: string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  // The unit policy knows a starting figure by this prefix.
  id: `${source === STARTING_SOURCE ? "seed" : source}:${value}`,
  value,
  source,
  date: source === STARTING_SOURCE ? "" : "2026-09-26T21:30:17.931Z",
  normalized: { raw: `${value} km`, canonicalValue: value, canonicalUnit: "km", confidence: 1 },
  ...over,
});
const report = (value: number, outlet: string, over: Partial<SpecClaim> = {}) =>
  claim(value, `${outlet} · https://example.com/${value}`, {
    sourceId: `${outlet}|${value}`,
    evidence: `a range of ${value} km`,
    ...over,
  });
const range = (...claims: SpecClaim[]): SpecAttribute => ({
  key: "range",
  label: "Range",
  unit: "km",
  semantic: "range.max",
  canonicalUnit: "km",
  discoveredBy: "seed",
  claims,
});
const drone = (over: Partial<Drone> = {}): Drone => ({
  id: "geran-2",
  name: "Geran-2",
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
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

describe("the seed", () => {
  it("credits no figure and no note to an outlet or a date", () => {
    const rows = SEED_DRONES.flatMap((d) => [...d.specs.flatMap((s) => s.claims), ...d.evolution]);
    expect(rows.length).toBeGreaterThan(50);
    expect(rows.filter((r) => r.source !== STARTING_SOURCE || r.date !== "")).toEqual([]);
  });

  it("dates every entry the day it was written, so a fresh install calls none of them new", () => {
    const days = SEED_DRONES.flatMap((d) => [d.createdAt, d.updatedAt]);
    expect([...new Set(days)]).toEqual(["2026-10-05T00:00:00.000Z"]);
    expect(buildBriefing(SEED_DRONES, [], Date.parse(AT))).toMatchObject({
      newSystems: [],
      newClaims: [],
    });
    const week = { from: Date.parse(AT) - 7 * 86_400_000, to: Infinity };
    expect(weekFigures(SEED_DRONES, new Map(), week).rows).toEqual([]);
  });

  it("holds nothing the repair would change", () => {
    for (const d of SEED_DRONES)
      expect(repairDrone(d).changes.filter((c) => c.kind === "starting_data")).toEqual([]);
  });
});

describe("what starting data counts for", () => {
  const start = (v: number) => claim(v, STARTING_SOURCE);

  it("is shown without a source, and differing starting figures are not a dispute", () => {
    const c = consensus(range(start(1000), start(2000), start(5000)));
    expect(c).toMatchObject({
      display: "2000 km",
      sources: 0,
      disputed: false,
      confidence: "low",
      observedSpread: { min: 1000, max: 5000 },
    });
  });

  it("gives way to a report, whatever the report's grade", () => {
    const c = consensus(range(start(2000), start(2500), report(1500, "Outlet A")));
    expect(c).toMatchObject({ display: "1500 km", sources: 1, unconfirmedClaims: 2 });
  });

  it("still speaks when the only report's unit is unknown, which gives no figure", () => {
    const noUnit: SpecClaim = {
      id: "r1",
      value: 9,
      source: "Outlet A · https://example.com/9",
      sourceId: "a|9",
      date: AT,
      evidence: "a range of 9",
    };
    const s = range(start(2000), noUnit);
    expect(consensus(s)).toMatchObject({ display: "2000 km", sources: 0, heldBack: 1 });
  });

  it("does not lend its value the sources of a report in the headline figure", () => {
    const bare = (value: number | string, source: string): SpecClaim => ({
      id: `${source}${value}`,
      value,
      source,
      date: source === STARTING_SOURCE ? "" : AT,
    });
    const head = (...claims: SpecClaim[]) => headlineFigure(drone({ specs: [range(...claims)] }));
    expect(head(bare(3, STARTING_SOURCE), bare(7, "Outlet A"))).toMatchObject({
      display: "7 (unit not evidenced)",
      sources: 1,
    });
    expect(head(bare(3, STARTING_SOURCE), bare("100–200", "Outlet A"))).toMatchObject({
      display: "3 (unit not evidenced)",
      sources: 0,
    });
  });

  it("is no witness for a figure a report gives, nor for its own", () => {
    const s = range(start(1500), start(1501), report(1500, "Outlet A"));
    expect(independentSourceCount(s, s.claims[2]!)).toBe(1);
    expect(independentSourceCount(range(start(1500), start(1501)), start(1500))).toBe(0);
    expect(explainFigureSources(s, s.claims[0]!).flatMap((g) => g.claims)).toEqual([s.claims[2]]);
  });

  it("neither sets a report aside nor corrects its unit", () => {
    const off = report(9000, "Outlet A");
    const s = range(start(1500), start(1500), off);
    expect(groundAgainst(s, s.claims[0]!, off, s.claims)).toBeUndefined();
    // 3 000 against an agreed 3 is metres read as kilometres, when two sources agree on 3.
    const slip = (a: SpecClaim, b: SpecClaim) =>
      detectCorrection(range(a, b, report(3000, "Outlet A")), 2, AT);
    expect(slip(report(3, "Outlet B"), report(3, "Outlet C"))?.kind).toBe("unit");
    expect(slip({ ...start(3), id: "s1" }, { ...start(3), id: "s2" })).toBeUndefined();
  });

  it("does not judge an outlet's accuracy", () => {
    const real = report(2500, "Militarnyi");
    const judged = (...others: SpecClaim[]) =>
      outletAccuracy([drone({ specs: [range(real, ...others)] })]).size;
    expect(judged(report(1000, "Outlet B"), report(1001, "Outlet C"))).toBeGreaterThan(0);
    expect(judged(start(1000), start(1001))).toBe(0);
  });

  it("counts once an analyst confirms it", () => {
    const d = drone({ specs: [range(start(1500))] });
    const next = reviewClaim(d, "range", d.specs[0]!.claims[0]!, {
      verdict: "confirmed",
      by: "analyst",
      at: AT,
    })!;
    expect(consensus(next.specs[0]!)).toMatchObject({ display: "1500 km", sources: 1 });
  });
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
const noDeals = { list: () => [], add: () => {}, update: () => {} } as ProcurementRepository;

describe("the repair of stored starting data", () => {
  const verification = {
    state: "uncertain" as const,
    checks: [],
    confidence: 0.2,
    coverage: 1,
    independentSources: 2,
    verifierVersion: "test",
    at: AT,
  };
  const backed = {
    verdict: "supported" as const,
    confidence: 0.75,
    at: AT,
    reason: "Two independent reports corroborate each other",
  };
  const setAside = { verdict: "outlier" as const, confidence: 0.75, at: AT };
  const old = () => claim(2000, "ISW", { verification });
  const note = {
    date: "2026-11-03T00:00:00.000Z",
    kind: "frequency" as const,
    description: "Video link hopped 868 → 2.4 GHz on captured airframe",
    source: "Serhii Flash",
  };
  const mine = { verdict: "confirmed" as const, by: "analyst" as const, at: AT };
  // Every claim that is not starting data, though it names an outlet the starting data named.
  const others = [
    claim(1, "TASS", { extractionEngine: "combined", evidence: "1 km" }),
    claim(2, "Forbes", { sourceId: "forbes|2" }),
    claim(3, "Rybar", { review: mine }),
    claim(4, "Analyst paste", { evidence: "4 km" }),
    claim(5, "https://en.wikipedia.org/wiki/HESA_Shahed_136", {
      extractionEngine: "reference",
      evidence: "5 km",
    }),
    claim(6, "Some Outlet"),
  ];
  const typedByAnalyst = {
    date: "2026-11-05T00:00:00.000Z",
    kind: "other" as const,
    description: "Promoted from intake queue",
    source: "TASS",
  };
  const stored = () =>
    repo([
      drone({
        specs: [
          range(
            old(),
            claim(2010, "GUR briefing", { verification, adjudication: backed }),
            claim(9000, "OSINT", { adjudication: setAside }),
            ...others,
          ),
        ],
        evolution: [note, typedByAnalyst],
      }),
    ]);

  it("takes off the invented outlet and date and leaves every other claim as it was", () => {
    const drones = stored();
    const rep = repairCatalog(drones, noDeals, { now: Date.parse(AT) });
    const d = drones.get("geran-2")!;
    const [first, second, third, ...rest] = d.specs[0]!.claims;
    expect(first).toEqual({
      ...old(),
      source: STARTING_SOURCE,
      date: "",
      verification: { ...verification, independentSources: 0 },
    });
    // The check that backed it counted the invented outlets; one that set a figure aside stays.
    expect(second).toMatchObject({ value: 2010, source: STARTING_SOURCE, date: "" });
    expect(second!.adjudication).toBeUndefined();
    expect(third).toMatchObject({ source: STARTING_SOURCE, adjudication: setAside });
    expect(rest).toEqual(others);
    expect(d.evolution).toEqual([{ ...note, source: STARTING_SOURCE, date: "" }, typedByAnalyst]);
    expect(repairLedgerEntry(rep)!.after.byKind).toEqual({ starting_data: 1 });
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
  });

  it("can be taken back from its ledger event, and then stays taken back", () => {
    const drones = stored();
    const before = structuredClone(drones.get("geran-2")!);
    const event = repairLedgerEntry(repairCatalog(drones, noDeals))!;
    // The ledger stores JSON.
    const row = repairRemovals(JSON.parse(JSON.stringify(event.before)))[0]!;
    if (row.kind !== "labels") throw new Error("the run took no labels off");
    const kept = { by: "analyst", at: AT };
    const back = restoreStartingLabels(row.droneId, row.labels, { drones }, AT)!;
    expect(back.specs[0]!.claims.slice(0, 3)).toEqual(
      before.specs[0]!.claims.slice(0, 3).map((c) => ({ ...c, kept })),
    );
    expect(back.evolution).toEqual([{ ...note, kept }, typedByAnalyst]);
    expect(repairCatalog(drones, noDeals).entries).toEqual([]);
    // Asked twice, there is nothing left to put back.
    expect(restoreStartingLabels(row.droneId, row.labels, { drones }, AT)).toBeUndefined();
  });

  it("reads a malformed label row as nothing", () => {
    expect(
      repairRemovals({
        startingLabels: [
          { droneId: "a", labels: { claims: [{ claimId: "x" }], notes: "y" } },
          { labels: { claims: [{ claimId: "x", source: "ISW" }] } },
          null,
        ],
      }),
    ).toEqual([]);
  });
});

describe("what the provenance sheet says of a claim with no saved post", () => {
  const says = (c: SpecClaim) => noPostOrigin(c);

  it("names starting data, an import, a paste and an analyst's entry as what they are", () => {
    expect(says(claim(1, STARTING_SOURCE)).text).toMatch(/^Starting data: .*not count as a source/);
    const wiki = "https://en.wikipedia.org/wiki/HESA_Shahed_136";
    expect(says(claim(1, wiki, { extractionEngine: "reference" }))).toEqual({
      text: "Imported from Wikipedia on 2026-09-26. No post reported it.",
      href: wiki,
    });
    const item = "https://www.wikidata.org/wiki/Q1";
    expect(says(claim(1, item, { extractionEngine: "reference" })).text).toContain("Wikidata");
    expect(says(claim(1, "Analyst paste", { evidence: "1 km" })).text).toBe(
      "Read from text an analyst pasted on 2026-09-26. No post is saved.",
    );
    const page = "https://www.example.com/system";
    expect(says(claim(1, page, { extractionEngine: "combined" }))).toEqual({
      text: "Read from a web page an analyst pasted on 2026-09-26. No post is saved.",
      href: page,
    });
    expect(says(claim(1, "Analyst", { extractionEngine: "analyst" })).text).toBe(
      "Entered by an analyst on 2026-09-26.",
    );
    expect(says(report(1, "Outlet A")).text).toBe("The source post is no longer in the archive.");
  });

  it("claims no origin it cannot show", () => {
    expect(says(claim(6, "Some Outlet")).text).toContain("nothing says how this figure came in");
  });
});
