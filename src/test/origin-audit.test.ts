import { describe, expect, it } from "vitest";
import {
  decideOrigin,
  fillStoodOn,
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
