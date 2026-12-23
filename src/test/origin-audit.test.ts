import { describe, expect, it } from "vitest";
import {
  decideOrigin,
  fillStoodOn,
  majorityOrigin,
  reportFillHolds,
  withdrawOriginFill,
  originFillReason,
  originFor,
  originProposal,
  originStanding,
  originTally,
  withholdOrigin,
  withOriginClaim,
} from "@/entities/drone/origin-audit";
import { organisationIndex } from "@/entities/drone/organisation-country";
import { outletKey } from "@/entities/source/outlet-record";
import { repairDrone } from "@/entities/drone/repair";
import type { Drone, Extraction } from "@/entities/drone/types";

const AT = "2026-11-05T00:00:00.000Z";

const drone = (origin: string, countries: string[] = []): Drone => {
  let d = {
    id: "pac-2",
    name: "PAC-2",
    aliases: [],
    domain: "Air",
    origin,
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
  } as Drone;
  countries.forEach((country, i) => {
    d = withOriginClaim(d, { country, source: `s${i}`, candidateId: `c${i}`, at: AT });
  });
  return d;
};

describe("the origin a report gives a system", () => {
  it("is the system's own extraction, not the digest's top-level origin", () => {
    // PAC-2's case: a 31-system digest, top-level origin RU, PAC-2's own extraction without one.
    const e = {
      name: "PAC-2",
      origin: "RU",
      systemExtractions: [
        { name: "PAC-2", specs: [], rfBands: [] },
        { name: "Geran-2", origin: "RU", specs: [], rfBands: [] },
      ],
    } as unknown as Extraction;
    expect(originFor(e, { name: "PAC-2" })).toBeUndefined();
    expect(originFor(e, { name: "Geran-2" })).toBe("RU");
  });

  it("falls back to the top-level origin only for a report about that one system", () => {
    const e = { name: "PAC-2", origin: "United States" } as unknown as Extraction;
    expect(originFor(e, { name: "PAC-2" })).toBe("US");
    expect(originFor(e, { name: "Patriot" })).toBeUndefined();
  });

  it("counts each candidate once", () => {
    const d = drone("??", ["US"]);
    expect(withOriginClaim(d, { country: "US", source: "s", candidateId: "c0", at: AT })).toBe(d);
  });
});

describe("counting the sources behind an origin", () => {
  const from = (...sources: string[]) => {
    let d = drone("??", []);
    sources.forEach((source, i) => {
      d = withOriginClaim(d, {
        country: "US",
        source,
        sourceId: `p${i}`,
        candidateId: `c${i}`,
        at: AT,
      });
    });
    return d;
  };

  it("counts one outlet once, however many of its reports give the country", () => {
    const d = from("Outlet · https://o.example/1", "Outlet · https://o.example/2");
    expect(originTally(d)).toEqual([{ country: "US", count: 1, reports: 2 }]);
    expect(originProposal(d)).toBeUndefined();
    const two = from("Outlet · https://o.example/1", "Other · https://other.example/2");
    expect(originProposal(two)).toMatchObject({ kind: "fill", country: "US", support: 2 });
  });

  it("counts two outlets that carry one text, or are one echo network, once", () => {
    const d = from("Outlet · https://o.example/1", "Other · https://other.example/2");
    const post = (id: string) => ({
      id,
      outlet: id === "p0" ? "Outlet" : "Other",
      text: "",
      contentHash: "ffffffffffffffff",
    });
    expect(originTally(d, { post })[0]).toMatchObject({ count: 1, reports: 2 });
    const networks = new Map([
      [outletKey("Outlet"), "n1"],
      [outletKey("Other"), "n1"],
    ]);
    expect(originProposal(d, { ctx: { networks } })).toBeUndefined();
  });

  it("never takes a gap-only outlet or one on probation as a witness, but lets it disagree", () => {
    const d = from("Outlet · https://o.example/1", "Found · https://found.example/2");
    const gapOnly = new Set([outletKey("Found")]);
    expect(originTally(d, { ctx: { gapOnly } })).toEqual([{ country: "US", count: 1, reports: 2 }]);
    expect(originProposal(d, { ctx: { probation: gapOnly } })).toBeUndefined();
    // Two established outlets say US and a gap-only page says RU: not of one mind, no fill.
    let split = from("Outlet · https://o.example/1", "Other · https://other.example/2");
    split = withOriginClaim(split, {
      country: "RU",
      source: "Found · https://found.example/3",
      candidateId: "c9",
      at: AT,
    });
    expect(originTally(split, { ctx: { gapOnly } })).toEqual([
      { country: "US", count: 2, reports: 2 },
      { country: "RU", count: 0, reports: 1 },
    ]);
    expect(originProposal(split, { ctx: { gapOnly } })).toBeUndefined();
  });
});

describe("what the reports support", () => {
  it("fills an unknown origin two reports agree on, and the repair applies it", () => {
    const d = drone("??", ["US", "US"]);
    expect(originProposal(d)).toMatchObject({ kind: "fill", country: "US" });
    expect(repairDrone(d).drone.origin).toBe("US");
  });

  it("leaves an unknown origin the reports split on", () => {
    expect(originProposal(drone("??", ["US", "US", "GB"]))).toBeUndefined();
  });

  it("proposes, never applies, a change most reports support", () => {
    const d = drone("RU", ["US", "US", "US", "RU"]);
    expect(originProposal(d)).toMatchObject({ kind: "change", country: "US", support: 3 });
    expect(repairDrone(d).drone.origin).toBe("RU");
  });

  it("needs a majority and at least two reports", () => {
    expect(originProposal(drone("RU", ["US"]))).toBeUndefined();
    expect(originProposal(drone("RU", ["US", "US", "RU", "RU"]))).toBeUndefined();
  });
});

describe("the analyst's decision", () => {
  it("sets the origin and turns down the rest, so nothing is proposed again", () => {
    const set = decideOrigin(drone("RU", ["US", "US", "RU"]), "US", AT);
    expect(set.origin).toBe("US");
    expect(set.originReview).toMatchObject({ origin: "US", turnedDown: ["RU"], by: "analyst" });
    expect(originProposal(set)).toBeUndefined();
  });

  it("keeping the stored origin outranks any number of later reports", () => {
    let kept = decideOrigin(drone("IR", ["RU", "RU", "RU"]), "IR", AT);
    for (let i = 10; i < 20; i++)
      kept = withOriginClaim(kept, { country: "RU", source: "s", candidateId: `n${i}`, at: AT });
    expect(originProposal(kept)).toBeUndefined();
  });
});

describe("an analyst's decision outranks the system's fill", () => {
  const auto = { at: AT, previous: "??", origin: "IR", reports: 2, sources: ["a", "b"] };

  it("removes the originAuto marker when the analyst decides the origin", () => {
    const filled = { ...drone("IR", ["IR", "IR"]), originAuto: auto };
    const decided = decideOrigin(filled, "RU", AT);
    expect(decided.originAuto).toBeUndefined();
    expect("originAuto" in decided).toBe(false);
    expect(decided.origin).toBe("RU");
  });

  it("repairDrone sets no originAuto on an entry the analyst decided", () => {
    const decided = decideOrigin(drone("??", ["IR", "IR"]), "RU", AT);
    expect(repairDrone(decided, undefined, AT).drone.originAuto).toBeUndefined();
  });
});

describe("taking back an origin the system filled", () => {
  const auto = { at: AT, previous: "??", origin: "IR", reports: 2, sources: ["a", "b"] };
  const filled = (countries: string[]) => ({ ...drone("IR", countries), originAuto: auto });
  const LATER = "2026-11-06T00:00:00.000Z";

  it("restores the previous origin and keeps the marker with when and why", () => {
    const back = withdrawOriginFill(filled(["IR", "IR"]), "invariant: no report", LATER)!;
    expect(back.origin).toBe("??");
    expect(back.originAuto).toEqual({
      ...auto,
      revokedAt: LATER,
      flaps: 1,
      peakEvidence: 2,
      revokedReason: "invariant: no report",
    });
  });

  it("does nothing for an analyst's origin, a changed origin, or a fill already withdrawn", () => {
    const decided = decideOrigin(filled(["IR", "IR"]), "IR", AT);
    expect(withdrawOriginFill({ ...decided, originAuto: auto }, "x", LATER)).toBeUndefined();
    expect(
      withdrawOriginFill({ ...filled(["IR", "IR"]), origin: "UA" }, "x", LATER),
    ).toBeUndefined();
    const back = withdrawOriginFill(filled(["IR", "IR"]), "x", LATER)!;
    expect(withdrawOriginFill(back, "x", LATER)).toBeUndefined();
    expect(withdrawOriginFill(drone("IR", ["IR", "IR"]), "x", LATER)).toBeUndefined();
  });

  it("reads what an older fill rested on from its outlets, not from its count of reports", () => {
    const old = { ...auto, reports: 6, sources: ["Wire · u1", "Wire · u2", "Post · u3"] };
    expect(fillStoodOn(old)).toBe(2);
    expect(fillStoodOn({ ...old, counted: "sources" })).toBe(6);
    expect(fillStoodOn({ ...auto, sources: [] })).toBe(2);
    expect(originStanding(filled(["IR", "IR"]))).toMatchObject({
      state: "auto",
      counted: "reports",
    });
    expect(
      originStanding({ ...filled(["IR", "IR"]), originAuto: { ...auto, counted: "sources" } }),
    ).toMatchObject({ state: "auto", counted: "sources" });
  });

  it("holds a fill with two outlets, not one with two reports of one outlet or two feeds of it", () => {
    const from = (sources: string[], previous = "??") => {
      let d = drone("IR");
      sources.forEach((source, i) => {
        d = withOriginClaim(d, { country: "IR", source, candidateId: `c${i}`, at: AT });
      });
      return { ...d, originAuto: { ...auto, previous } };
    };
    expect(reportFillHolds(from(["Wire · u1", "Post · u2"]))).toBe(true);
    expect(reportFillHolds(from(["Wire · u1", "Wire · u2"]))).toBe(false);
    expect(reportFillHolds(from(["Wire (War) · u1", "Wire (Economy) · u2"]))).toBe(false);
    // A change of a stored country is not judged: taking it back would restore that country.
    expect(reportFillHolds(from(["Wire · u1", "Wire · u2"], "RU"))).toBe(true);
  });

  it("is not filled again on the same reports, and is once more reports give the country", () => {
    const back = withdrawOriginFill(filled(["IR", "IR"]), "x", LATER)!;
    const same = repairDrone(back, undefined, LATER).drone;
    expect(same.origin).toBe("??");
    expect(same.originAuto?.revokedAt).toBe(LATER);
    const more = withOriginClaim(back, {
      country: "IR",
      source: "s9",
      candidateId: "c9",
      at: LATER,
    });
    // More reports are not enough inside the cool-down (one day after the first withdrawal).
    expect(repairDrone(more, undefined, LATER).drone.origin).toBe("??");
    const AFTER = "2026-11-07T00:00:00.000Z";
    const again = repairDrone(more, undefined, AFTER).drone;
    expect(again.origin).toBe("IR");
    expect(again.originAuto).toMatchObject({
      at: AFTER,
      reports: 3,
      previous: "??",
      flaps: 1,
      peakEvidence: 3,
    });
    expect(again.originAuto?.revokedAt).toBeUndefined();
  });
});

describe("origin rules (step 8)", () => {
  it("changes a stored origin no report gives when every report gives one other country", () => {
    // PAC-2's case: "RU" from a digest's top-level origin, every later report "US".
    const d = drone("RU", ["US", "US", "US"]);
    expect(originProposal(d)).toMatchObject({ kind: "change", country: "US", auto: true });
    const r = repairDrone(d, undefined, AT);
    expect(r.drone.origin).toBe("US");
    expect(r.drone.originAuto).toMatchObject({ previous: "RU", origin: "US", reports: 3 });
    expect(originStanding(r.drone)).toMatchObject({ state: "auto", previous: "RU" });
    // The way back restores what was there.
    expect(withdrawOriginFill(r.drone, "test", AT)?.origin).toBe("RU");
  });

  it("never flips a disputed origin: two countries each with support", () => {
    const d = drone("RU", ["US", "US", "US", "RU", "RU"]);
    expect(originStanding(d)).toMatchObject({ state: "disputed" });
    expect(repairDrone(d, undefined, AT).drone.origin).toBe("RU");
    // Neither the stored country: still never flipped, since the reports disagree.
    const split = drone("CN", ["US", "US", "IR", "IR"]);
    expect(originStanding(split)).toMatchObject({ state: "disputed" });
    expect(repairDrone(split, undefined, AT).drone.origin).toBe("CN");
  });

  describe("when a clear majority of the sources contradicts it", () => {
    const n = (country: string, count: number) => Array.from({ length: count }, () => country);
    // Geran-4 as it stood on 2026-12-23: 18 sources for Russia, two for Ukraine, one for Iran.
    const geran4 = () => drone("UA", [...n("RU", 18), ...n("UA", 2), "IR"]);

    it("changes a stored origin, keeps the dissent on the marker and can put it back", () => {
      const r = repairDrone(geran4(), undefined, AT).drone;
      expect(r.origin).toBe("RU");
      expect(r.originAuto).toMatchObject({ previous: "UA", origin: "RU", reports: 18, against: 3 });
      expect(originFillReason("Geran-4", r.originAuto!)).toBe(
        "Geran-4: origin UA changed to RU; 18 independent source(s) give it against 3 that give another country",
      );
      expect(originStanding(r)).toMatchObject({ state: "auto", previous: "UA", against: 3 });
      expect(withdrawOriginFill(r, "test", AT)?.origin).toBe("UA");
      // The analyst puts it back, and it stays.
      const back = decideOrigin(r, "UA", AT);
      expect(repairDrone(back, undefined, AT).drone.origin).toBe("UA");
    });

    it("fills an unknown origin over the dissent", () => {
      const r = repairDrone(drone("??", [...n("UA", 10), "RU", "RU"]), undefined, AT).drone;
      expect(r.origin).toBe("UA");
      expect(r.originAuto).toMatchObject({ previous: "??", against: 2 });
      expect(originFillReason("FP-5", r.originAuto!)).toMatch(/unknown origin filled with UA; 10 /);
    });

    it("needs five sources, and five for each one against", () => {
      const after = (origin: string, claims: string[]) =>
        repairDrone(drone(origin, claims), undefined, AT).drone.origin;
      expect(after("UA", [...n("RU", 5), "UA"])).toBe("RU");
      expect(after("UA", [...n("RU", 4), "UA"])).toBe("UA");
      expect(after("UA", [...n("RU", 9), "UA", "UA"])).toBe("UA");
      expect(after("UA", [...n("RU", 9), "UA", "IR"])).toBe("UA");
      expect(after("??", [...n("RU", 4), "UA"])).toBe("??");
      // Geran-2's split, were it not an import.
      expect(after("IR", [...n("RU", 14), ...n("IR", 11)])).toBe("IR");
    });

    it("counts sources and not reports, and a source that is no witness still counts against", () => {
      let one = drone("UA", ["UA"]);
      for (let i = 0; i < 20; i++)
        one = withOriginClaim(one, {
          country: "RU",
          source: `Wire · u${i}`,
          candidateId: `w${i}`,
          at: AT,
        });
      expect(repairDrone(one, undefined, AT).drone.origin).toBe("UA");
      // Five for each side, four of them known only through gap collection: no witnesses, and
      // still five against.
      const even = drone("UA", [...n("RU", 5), ...n("UA", 5)]);
      const gapOnly = new Set(["s6", "s7", "s8", "s9"]);
      expect(originTally(even, { ctx: { gapOnly } })[1]).toMatchObject({ country: "UA", count: 1 });
      expect(majorityOrigin(even, { ctx: { gapOnly } })).toBeUndefined();
    });

    it("never overrules an import, or a country the maker's other systems share", () => {
      const imported = { ...geran4(), reference: { importedAt: AT } } as Drone;
      expect(repairDrone(imported, undefined, AT).drone.origin).toBe("UA");
      // TENCORE's TOR, a Ukrainian ground vehicle that shares its name with the Russian Tor.
      const made = (id: string): Drone => ({ ...drone("UA"), id, manufacturer: "Tencore" });
      const orgs = organisationIndex([made("a"), made("b"), made("c")]);
      const tor = { ...geran4(), manufacturer: "Tencore" };
      const run = (d: Drone) =>
        repairDrone(d, undefined, AT, true, undefined, undefined, { orgs }).drone.origin;
      expect(run(tor)).toBe("UA");
      expect(run({ ...tor, origin: "??" })).toBe("??");
      expect(run(geran4())).toBe("RU");
      // Nor when no report names the maker's country.
      const unnamed = { ...drone("??", [...n("RU", 18), "IR"]), manufacturer: "Tencore" };
      expect(run(unnamed)).toBe("??");
      expect(run({ ...unnamed, origin: "IR" })).toBe("IR");
      // And one made before the maker had its systems is taken back.
      const made18 = repairDrone(tor, undefined, AT).drone;
      expect(made18.origin).toBe("RU");
      expect(reportFillHolds(made18)).toBe(true);
      expect(reportFillHolds(made18, { orgs })).toBe(false);
      // The analyst still gets it as a proposal.
      expect(originProposal(tor, { orgs })).toMatchObject({ kind: "change", country: "RU" });
      expect(originProposal(tor, { orgs })?.auto).toBeUndefined();
    });

    it("counts the entries merged into it, and spares what they were imported or ruled as", () => {
      const keeper = drone("UA", [...n("RU", 5), "UA"]);
      const donor = (over: Partial<Drone> = {}): Drone => {
        const d = drone("UA");
        const originClaims = Array.from({ length: 8 }, (_, i) => ({
          country: "UA",
          source: `d${i}`,
          candidateId: `d${i}`,
          at: AT,
        }));
        return { ...d, id: "donor", mergedInto: "pac-2", originClaims, ...over } as Drone;
      };
      const run = (d: Drone, group: Drone[]) =>
        repairDrone(d, undefined, AT, true, undefined, undefined, { group }).drone.origin;
      expect(run(keeper, [])).toBe("RU");
      expect(run(keeper, [donor()])).toBe("UA");
      const quiet = { originClaims: [] };
      expect(run(keeper, [donor(quiet)])).toBe("RU");
      expect(run(keeper, [donor({ ...quiet, reference: { importedAt: AT } } as never)])).toBe("UA");
      const review = { origin: "UA", turnedDown: [], at: AT, by: "analyst" as const };
      expect(run(keeper, [donor({ ...quiet, originReview: review })])).toBe("UA");
      // Together they can also be the majority, and one made before the merge is taken back.
      expect(run(drone("RU", ["UA", "RU"]), [donor()])).toBe("UA");
      const changed = repairDrone(keeper, undefined, AT).drone;
      expect(reportFillHolds(changed, { group: [donor()] })).toBe(false);
      // The merged entry itself is left alone.
      expect(run({ ...geran4(), mergedInto: "x" }, [])).toBe("UA");
    });

    it("does not flip a merged entry back and forth as reports arrive", () => {
      const own = drone("UA", n("UA", 1));
      const reports = (country: string, count: number, tag: string) =>
        Array.from({ length: count }, (_, i) => ({
          country,
          source: `${tag}${i}`,
          candidateId: `${tag}${i}`,
          at: AT,
        }));
      let keeper = own;
      const seen: string[] = [];
      for (const [ru, ua] of [
        [10, 2],
        [10, 3],
        [15, 3],
        [15, 4],
        [20, 4],
      ] as const) {
        const group = [
          {
            ...drone("RU"),
            id: "donor",
            mergedInto: "pac-2",
            originClaims: reports("RU", ru, "r"),
          },
        ];
        keeper = { ...keeper, originClaims: reports("UA", ua, "u") };
        const r = repairDrone(keeper, undefined, AT, true, undefined, undefined, { group });
        keeper = r.drone;
        seen.push(keeper.origin);
        expect(reportFillHolds(keeper, { group })).toBe(true);
      }
      expect(seen).toEqual(["RU", "RU", "RU", "RU", "RU"]);
      expect(keeper.originAuto).toMatchObject({ previous: "UA", reports: 10, against: 2 });
      // Nor do two reports of its own overrule eight of the entry merged into it.
      const ua8 = [
        { ...drone("UA"), id: "d", mergedInto: "x", originClaims: reports("UA", 8, "u") },
      ];
      const two = { ...drone("UA"), originClaims: reports("RU", 2, "r") };
      expect(originProposal(two, { group: ua8 })).toBeUndefined();
    });

    it("judges a merged entry on all its reports, and an analyst who agrees holds it", () => {
      const donor = (countries: string[], over: Partial<Drone> = {}) => {
        const d = drone("RU", countries);
        const originClaims = (d.originClaims ?? []).map((c) => ({
          ...c,
          source: `d-${c.source}`,
          candidateId: `d-${c.candidateId}`,
        }));
        return [{ ...d, id: "donor", mergedInto: "pac-2", originClaims, ...over } as Drone];
      };
      const apply = (d: Drone, group: Drone[]) =>
        repairDrone(d, undefined, AT, true, undefined, undefined, { group }).drone;
      // The one report against it is taken back: ten sources, nine of them the donor's.
      const r = apply(drone("UA", ["RU", "IR"]), donor(n("RU", 9)));
      expect(r.origin).toBe("RU");
      const agreed = { ...r, originClaims: r.originClaims!.filter((c) => c.country === "RU") };
      expect(reportFillHolds(agreed, { group: donor(n("RU", 9)) })).toBe(true);
      // An entry with no reports of its own is judged by the donor's.
      const bare = apply(drone("UA"), donor([...n("RU", 10), "UA"]));
      expect(bare.origin).toBe("RU");
      expect(reportFillHolds(bare, { group: donor([...n("RU", 10), ...n("UA", 9)]) })).toBe(false);
      const changed = apply(drone("UA", [...n("RU", 10), "UA"]), []);
      const ruled = (origin: string) =>
        donor([], { originReview: { origin, turnedDown: [], at: AT, by: "analyst" } });
      expect(reportFillHolds(changed, { group: ruled("RU") })).toBe(true);
      expect(reportFillHolds(changed, { group: ruled("UA") })).toBe(false);
    });

    it("keeps a second change of an import that came without a country", () => {
      const card = { ...drone("??", ["UA", "UA"]), reference: { importedAt: AT } } as Drone;
      let d = repairDrone(card, undefined, AT).drone;
      expect(d.origin).toBe("UA");
      n("RU", 10).forEach((country, i) => {
        d = withOriginClaim(d, { country, source: `n${i}`, candidateId: `n${i}`, at: AT });
      });
      d = repairDrone(d, undefined, AT).drone;
      expect(d).toMatchObject({ origin: "RU", originAuto: { previous: "UA", against: 2 } });
      expect(reportFillHolds(d)).toBe(true);
    });

    it("keeps one it gave an import that came without a country", () => {
      const card = {
        ...drone("??", [...n("UA", 10), "RU"]),
        reference: { importedAt: AT },
      } as Drone;
      const r = repairDrone(card, undefined, AT).drone;
      expect(r.origin).toBe("UA");
      expect(reportFillHolds(r)).toBe(true);
    });

    it("does not return on the same sources by way of an unknown origin", () => {
      // No report gives the stored UA: once taken back it would be withheld, then filled anew.
      const r = repairDrone(drone("UA", [...n("RU", 10), "IR"]), undefined, AT).drone;
      expect(r.origin).toBe("RU");
      const back = withdrawOriginFill(r, "paused", AT)!;
      expect(back.origin).toBe("UA");
      expect(withholdOrigin(back, organisationIndex([]))).toBe(false);
      expect(repairDrone(back, undefined, "2027-01-05T00:00:00.000Z").drone.origin).toBe("UA");
    });

    it("holds until it falls under three to one", () => {
      const at = (ru: number, ua: number) => ({
        ...drone("RU", [...n("RU", ru), ...n("UA", ua)]),
        originAuto: {
          at: AT,
          previous: "UA",
          origin: "RU",
          reports: 10,
          counted: "sources" as const,
          against: 2,
          sources: [],
        },
      });
      expect(reportFillHolds(at(9, 3))).toBe(true);
      expect(originStanding(at(9, 3))).toMatchObject({ state: "auto" });
      expect(reportFillHolds(at(8, 3))).toBe(false);
      // The page says the system set it, and how to put it back, until the nightly check acts.
      expect(originStanding(at(8, 3))).toMatchObject({ state: "auto", previous: "UA" });
      const taken = withdrawOriginFill(at(8, 3), "x", AT)!;
      expect(originStanding(taken)).toMatchObject({ state: "disputed" });
      expect(reportFillHolds(at(2, 0))).toBe(true);
      expect(reportFillHolds(at(1, 0))).toBe(false);
      // Withdrawn, it does not come back on the same sources.
      const back = withdrawOriginFill(at(10, 2), "x", AT)!;
      expect(back.origin).toBe("UA");
      expect(repairDrone(back, undefined, "2027-01-05T00:00:00.000Z").drone.origin).toBe("UA");
    });
  });

  it("never touches an origin the analyst set, whatever the reports say", () => {
    let kept = decideOrigin(drone("IR", []), "IR", AT);
    for (let i = 0; i < 6; i++)
      kept = withOriginClaim(kept, {
        country: "RU",
        source: `s${i}`,
        candidateId: `n${i}`,
        at: AT,
      });
    expect(originProposal(kept)).toBeUndefined();
    expect(repairDrone(kept, undefined, AT).drone.origin).toBe("IR");
    expect(originStanding(kept)).toMatchObject({ state: "analyst", origin: "IR" });
  });

  it("never changes the origin an entry was imported with", () => {
    const d = {
      ...drone("RU", ["US", "US"]),
      reference: { importedAt: AT } as Drone["reference"],
    } as Drone;
    // Still proposed to the analyst: two reports that disagree are worth a look.
    expect(originProposal(d)).toMatchObject({ kind: "change", country: "US" });
    expect(originProposal(d)?.auto).toBeUndefined();
  });

  it("withholds an origin nothing on record gives, until two sources agree", () => {
    const index = organisationIndex([]);
    const d = drone("RU", ["UA"]);
    expect(withholdOrigin(d, index)).toBe(true);
    const held = repairDrone(d, undefined, AT, true, undefined, undefined, undefined, true).drone;
    expect(held).toMatchObject({ origin: "??", originAuto: { previous: "RU", origin: "??" } });
    expect(originFillReason("X", held.originAuto!)).toMatch(/origin RU withheld/);
    // The loop's cap holds it back like any other origin decision.
    expect(
      repairDrone(d, undefined, AT, false, undefined, undefined, undefined, true).drone.origin,
    ).toBe("RU");
    const back = withdrawOriginFill(held, "undone", AT)!;
    expect(back.origin).toBe("RU");
    expect(withholdOrigin(back, index)).toBe(false);
    const second = withOriginClaim(held, {
      country: "UA",
      source: "another",
      candidateId: "c9",
      at: AT,
    });
    expect(repairDrone(second, undefined, AT).drone.origin).toBe("UA");
  });

  it("withholds no origin a report gives, no analyst's, and none without a report", () => {
    const index = organisationIndex([]);
    expect(withholdOrigin(drone("RU", ["UA", "RU"]), index)).toBe(false);
    expect(withholdOrigin(drone("RU"), index)).toBe(false);
    expect(withholdOrigin(decideOrigin(drone("RU", ["UA"]), "RU", AT), index)).toBe(false);
  });

  it("does not withhold an origin a report on a merged entry gives", () => {
    const index = organisationIndex([]);
    const keeper = drone("RU", ["UA"]);
    expect(withholdOrigin(keeper, index, [drone("RU", ["RU"])])).toBe(false);
    expect(withholdOrigin(keeper, index, [drone("RU", ["UA"])])).toBe(true);
  });

  it("does not change an origin while the loop's cap is spent", () => {
    const d = drone("RU", ["US", "US"]);
    expect(repairDrone(d, undefined, AT, false).drone.origin).toBe("RU");
  });
});
