import { describe, expect, it } from "vitest";
import { detectCorrection } from "@/entities/drone/auto-correction";
import { specIdentity } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { autoCorrect, correctionTrust, evidenceBacked } from "@/shared/infra/ingest/auto-correct";
import { needsCheck } from "@/shared/infra/ingest/contradictions";
import { TRUST_MIN_REVIEWS } from "@/shared/infra/ingest/earned-trust";
import { createCatalogMutations } from "@/shared/infra/catalog-operations";
import type {
  AutoCorrection,
  Candidate,
  ClaimReview,
  Drone,
  SpecAttribute,
  SpecClaim,
} from "@/entities/drone/types";
import type { CandidateRepository, DroneRepository } from "@/shared/contracts/repository";

const AT = "2026-10-20T12:00:00.000Z";
const NOW = Date.parse(AT);

const point = (value: number, unit: string, source: string, over: Partial<SpecClaim> = {}) => ({
  value,
  source,
  date: "2026-10-01T00:00:00.000Z",
  evidence: `${value} ${unit}`,
  normalized: {
    raw: `${value} ${unit}`,
    canonicalValue: value,
    canonicalUnit: unit,
    confidence: 1,
  },
  ...over,
});

const spec = (
  semantic: string,
  unit: string,
  claims: SpecClaim[],
  key = semantic.replace(".", "_"),
): SpecAttribute => ({
  key,
  label: key,
  unit,
  semantic,
  canonicalUnit: unit,
  discoveredBy: "ai",
  claims,
});

const range = (...claims: SpecClaim[]) => spec("range.max", "km", claims);

const drone = (id: string, specs: SpecAttribute[]): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs,
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
});

function repo(initial: Drone[]) {
  const ds = initial.map((d) => structuredClone(d));
  const drones = {
    list: () => ds,
    get: (id: string) => ds.find((d) => d.id === id),
    upsert: (d: Drone) => {
      const i = ds.findIndex((x) => x.id === d.id);
      if (i >= 0) ds[i] = d;
      else ds.push(d);
    },
    remove: () => {},
    search: () => ds,
  } as DroneRepository;
  return { drones, all: () => ds };
}

/** Two agreeing outlets and one that read metres as kilometres. */
const slipped = () =>
  range(point(40, "km", "Militarnyi"), point(41, "km", "TWZ"), point(40_000, "km", "Rybar"));

describe("detectCorrection", () => {
  it("reads a figure off by exactly a unit factor from agreeing sources as a unit slip", () => {
    expect(detectCorrection(slipped(), 2, AT)).toMatchObject({
      kind: "unit",
      basis: "consensus",
      value: 40,
      unit: "km",
      factor: 0.001,
      applied: false,
    });
    // m/s written as km/h: 30 against 108.
    const speed = spec("speed.max", "km/h", [
      point(108, "km/h", "a"),
      point(110, "km/h", "b"),
      point(30, "km/h", "c"),
    ]);
    expect(detectCorrection(speed, 2, AT)).toMatchObject({ kind: "unit", value: 108, factor: 3.6 });
  });

  it("leaves a disagreement that no conversion explains to the contradiction check", () => {
    const disputed = range(point(40, "km", "a"), point(40, "km", "b"), point(90, "km", "c"));
    expect(detectCorrection(disputed, 2, AT)).toBeUndefined();
    // Agreeing claims are never touched.
    expect(detectCorrection(slipped(), 0, AT)).toBeUndefined();
  });

  it("needs two other agreeing sources before correcting against them", () => {
    const pair = range(point(40, "km", "a"), point(40_000, "km", "b"));
    // With one other source either could be the slip; bounds decide instead.
    expect(detectCorrection(pair, 0, AT)).toBeUndefined();
    expect(detectCorrection(pair, 1, AT)).toMatchObject({
      kind: "unit",
      basis: "bounds",
      value: 40,
    });
  });

  it("corrects a lone out-of-bounds figure by the common slip, or calls it implausible", () => {
    expect(detectCorrection(range(point(0.02, "km", "a")), 0, AT)).toMatchObject({
      kind: "unit",
      basis: "bounds",
      value: 20,
      factor: 1000,
    });
    const absurd = spec("speed.max", "km/h", [point(90_000, "km/h", "a")]);
    expect(detectCorrection(absurd, 0, AT)).toMatchObject({ kind: "implausible", basis: "bounds" });
    expect(detectCorrection(range(point(40, "km", "a")), 0, AT)).toBeUndefined();
  });

  it("does not read a figure the report states verbatim as a slipped unit", () => {
    // "600 kilometres per hour" filed under an altitude: the number is what the report wrote,
    // so it is not a unit slip - it is a figure that does not belong on this attribute.
    const speed = spec("altitude.max", "km", [
      {
        value: 600,
        raw: "altitude and 600 kilometers",
        source: "sUAS News",
        date: "2026-10-01T00:00:00.000Z",
      },
    ]);
    expect(detectCorrection(speed, 0, AT)).toMatchObject({ kind: "implausible", basis: "bounds" });
    expect(detectCorrection(speed, 0, AT)).not.toMatchObject({ kind: "unit" });
  });

  it("leaves a sea-skimming altitude alone", () => {
    // The GQM-163 Coyote cruises at 9.1 m (30 ft): a loitering munition flies at metres, so
    // the figure is plausible and must not be read as kilometres.
    const seaSkimmer = spec("altitude.max", "m", [
      {
        value: "9.1 m",
        raw: "9.1 m",
        source: "Wikipedia",
        date: "2026-10-01T00:00:00.000Z",
      },
    ]);
    expect(detectCorrection(seaSkimmer, 0, AT)).toBeUndefined();
  });

  it("never flags an analyst's own value, text or a range", () => {
    const own = range(
      point(40, "km", "a"),
      point(40, "km", "b"),
      point(40_000, "km", "Analyst", { extractionEngine: "analyst" }),
    );
    expect(detectCorrection(own, 2, AT)).toBeUndefined();
    const text = range({ value: "classified", source: "a", date: AT });
    expect(detectCorrection(text, 0, AT)).toBeUndefined();
  });
});

const review = (verdict: ClaimReview["verdict"]): ClaimReview =>
  verdict === "rejected"
    ? { verdict, issue: "unit", at: AT, by: "analyst" }
    : { verdict, at: AT, by: "analyst" };

/** A drone whose slipped claim was found, and answered, before. */
const answered = (id: string, verdict: ClaimReview["verdict"]): Drone => {
  const s = slipped();
  const fix = detectCorrection(s, 2, AT)!;
  s.claims[2] = { ...s.claims[2]!, autoCorrection: fix, review: review(verdict) };
  return drone(id, [s]);
};

const history = (agreeing: number, disagreeing = 0) => [
  ...Array.from({ length: agreeing }, (_, i) => answered(`yes-${i}`, "rejected")),
  ...Array.from({ length: disagreeing }, (_, i) => answered(`no-${i}`, "confirmed")),
];

describe("autoCorrect", () => {
  it("applies a unit slip the other sources expose, with no analyst history", () => {
    const { drones, all } = repo([drone("lancet-3", [slipped()])]);
    expect(correctionTrust(all()).size).toBe(0);
    const rep = autoCorrect(drones, { now: NOW });
    expect(rep).toMatchObject({ proposed: 1, applied: 1, withdrawn: 0 });
    const s = all()[0]!.specs[0]!;
    expect(s.claims[2]!.autoCorrection).toMatchObject({ kind: "unit", basis: "consensus" });
    expect(s.claims[2]!.autoCorrection!.applied).toBe(true);
    // The dispute is settled without a model, and the claim itself is untouched.
    expect(consensus(s)).toMatchObject({ display: "40 km", disputed: false, sources: 3 });
    expect(needsCheck(s)).toBe(false);
    expect(s.claims[2]!.value).toBe(40_000);
  });

  it("reports each apply so the caller can write it to the ledger", () => {
    const { drones } = repo([drone("lancet-3", [slipped()])]);
    const rep = autoCorrect(drones, { now: NOW });
    expect(rep.changes).toHaveLength(1);
    expect(rep.changes[0]).toMatchObject({
      action: "applied",
      droneId: "lancet-3",
      specKey: "range_max",
      source: "Rybar",
      recorded: 40_000,
      finding: { kind: "unit", basis: "consensus", value: 40 },
    });
    // A second run changes nothing, so nothing is written twice.
    expect(autoCorrect(drones, { now: NOW + 1 }).changes).toEqual([]);
  });

  it("applies a finding the physical bounds alone back, with no analyst history", () => {
    const lone = () => range(point(40_000, "km", "Rybar"));
    const found = detectCorrection(lone(), 0, AT)!;
    expect(found.basis).toBe("bounds");
    expect(evidenceBacked(found)).toBe(false);
    const { drones, all } = repo([drone("lancet-3", [lone()])]);
    const rep = autoCorrect(drones, { now: NOW });
    expect(rep).toMatchObject({ proposed: 1, applied: 1 });
    expect(rep.changes).toMatchObject([{ action: "applied", finding: { basis: "bounds" } }]);
    expect(all()[0]!.specs[0]!.claims[0]!.autoCorrection!.applied).toBe(true);
  });

  it("keeps every finding a proposal when applying is switched off", () => {
    const { drones, all } = repo([drone("lancet-3", [slipped()])]);
    const rep = autoCorrect(drones, { now: NOW, apply: false });
    expect(rep).toMatchObject({ proposed: 1, applied: 0, changes: [] });
    expect(all()[0]!.specs[0]!.claims[2]!.autoCorrection!.applied).toBe(false);
  });

  it("never applies a kind analysts distrust, however well the sources agree", () => {
    const { drones, all } = repo([drone("lancet-3", [slipped()]), ...history(0, 10)]);
    expect(correctionTrust(all()).get("unit:consensus")!.state).toBe("distrusted");
    const rep = autoCorrect(drones, { now: NOW });
    expect(rep).toMatchObject({ proposed: 1, applied: 0 });
    const s = all().find((d) => d.id === "lancet-3")!.specs[0]!;
    expect(s.claims[2]!.autoCorrection!.applied).toBe(false);
  });

  it("un-applies it as soon as analysts distrust the kind, and says so", () => {
    const { drones, all } = repo([drone("lancet-3", [slipped()])]);
    autoCorrect(drones, { now: NOW });
    for (const d of history(0, 10)) drones.upsert(d);
    const rep = autoCorrect(drones, { now: NOW + 1 });
    expect(rep.withdrawn).toBe(1);
    expect(rep.changes).toMatchObject([{ action: "unapplied", droneId: "lancet-3" }]);
    const fix = all().find((d) => d.id === "lancet-3")!.specs[0]!.claims[2]!.autoCorrection;
    expect(fix?.applied).toBe(false);
  });

  it("un-applies a finding that stops matching, and says so", () => {
    const { drones, all } = repo([drone("lancet-3", [slipped()])]);
    autoCorrect(drones, { now: NOW });
    // A later report states the figure the claim recorded: the slip is no longer one.
    const d = all()[0]!;
    d.specs[0]!.claims.push(point(40_000, "km", "Another"), point(40_100, "km", "Third"));
    const rep = autoCorrect(drones, { now: NOW + 1 });
    // The consensus finding goes; what remains rests on the bounds alone, and is applied as such,
    // as it is on the two new figures that are out of bounds too.
    expect(rep.changes.map((c) => [c.action, c.finding.basis])).toEqual([
      ["unapplied", "consensus"],
      ["applied", "bounds"],
      ["applied", "bounds"],
      ["applied", "bounds"],
    ]);
    expect(all()[0]!.specs[0]!.claims[2]!.autoCorrection).toMatchObject({
      basis: "bounds",
      applied: true,
    });
  });

  it("applies it once analysts agree as well", () => {
    const { drones, all } = repo([drone("lancet-3", [slipped()]), ...history(TRUST_MIN_REVIEWS)]);
    expect(correctionTrust(all()).get("unit:consensus")!.state).toBe("earned");
    expect(autoCorrect(drones, { now: NOW }).applied).toBe(1);
  });

  it("leaves a claim an analyst has ruled on exactly as it is", () => {
    const before = answered("reviewed", "confirmed");
    const { drones, all } = repo([before]);
    expect(autoCorrect(drones, { now: NOW + 5 })).toMatchObject({ proposed: 0, withdrawn: 0 });
    expect(all()[0]).toEqual(before);
  });
});

describe("reviewCorrection", () => {
  const setup = () => {
    const s = slipped();
    const fix: AutoCorrection = detectCorrection(s, 2, AT)!;
    s.claims[2] = { ...s.claims[2]!, id: "original", autoCorrection: fix };
    const { drones, all } = repo([drone("lancet-3", [s])]);
    drones.confirmed = {
      read: async (id) => {
        const doc = drones.get(id);
        return doc && { doc, rev: 0 };
      },
      edit: async (id, apply) => {
        const fresh = drones.get(id)!;
        const next = apply(fresh);
        if (next !== fresh) drones.upsert(next);
        return next;
      },
      editAll: async () => {},
      create: async (doc) => doc,
    };
    const candidates = { list: () => [] as Candidate[] } as unknown as CandidateRepository;
    return {
      catalog: createCatalogMutations({ drones, candidates }),
      all,
      claim: s.claims[2]!,
      placement: specIdentity(s),
    };
  };

  it("accepting a unit correction rejects the misread figure and adds the corrected one", async () => {
    const { catalog, all, claim, placement } = setup();
    await catalog.reviewCorrection(
      "lancet-3",
      "range_max",
      claim,
      { outcome: "accept_proposal" },
      placement,
    );
    const claims = all()[0]!.specs[0]!.claims;
    expect(claims[2]!.review).toMatchObject({ verdict: "rejected", issue: "unit" });
    // The finding stays: it is what the corrector's trust is measured on.
    expect(claims[2]!.autoCorrection?.kind).toBe("unit");
    expect(claims[3]).toMatchObject({ source: "Analyst", value: 40 });
    expect(correctionTrust(all()).get("unit:consensus")).toMatchObject({ agreed: 1, disagreed: 0 });
  });

  it("keeping the figure confirms it and counts against the corrector", async () => {
    const { catalog, all, claim, placement } = setup();
    await catalog.reviewCorrection(
      "lancet-3",
      "range_max",
      claim,
      { outcome: "confirm_original" },
      placement,
    );
    expect(all()[0]!.specs[0]!.claims[2]!.review?.verdict).toBe("confirmed");
    expect(correctionTrust(all()).get("unit:consensus")).toMatchObject({ agreed: 0, disagreed: 1 });
  });

  it("a figure the analyst says belongs to another attribute is not agreement with a unit fix", async () => {
    const { catalog, all, claim } = setup();
    // A unit fix would have applied a value to a figure that is not this attribute's at all.
    await catalog.reviewClaim("lancet-3", "range_max", claim, {
      verdict: "rejected",
      issue: "attribute",
    });
    expect(correctionTrust(all()).get("unit:consensus")).toMatchObject({
      agreed: 0,
      disagreed: 1,
    });
  });

  it("a figure the analyst says belongs to another attribute agrees with an implausible finding", () => {
    // The corrector said the figure cannot stand on this attribute; the analyst says it is not
    // this attribute's figure. That is the same conclusion.
    const s = spec("altitude.max", "km", [
      {
        value: 600,
        raw: "altitude and 600 kilometers",
        source: "sUAS News",
        date: "2026-10-01T00:00:00.000Z",
      },
    ]);
    const fix = detectCorrection(s, 0, AT)!;
    s.claims[0] = {
      ...s.claims[0]!,
      autoCorrection: fix,
      review: { verdict: "rejected", issue: "attribute", at: AT, by: "analyst" },
    };
    const { all } = repo([drone("geran", [s])]);
    expect(correctionTrust(all()).get("implausible:bounds")).toMatchObject({
      agreed: 1,
      disagreed: 0,
    });
  });
});

describe("auto-correction edge cases", () => {
  it("detects a miles-vs-km slip via the 1.609 factor", () => {
    // Two sources say 40 km; a third says "25 miles" and the entry recorded the number with the
    // spec's unit, so 25 km sits 1.609 times off what the others agree on.
    const s = range(point(40, "km", "a"), point(41, "km", "b"), {
      value: 25,
      raw: "25 miles",
      source: "c",
      date: "2026-10-01T00:00:00.000Z",
      normalized: { raw: "25 miles", canonicalValue: 25, canonicalUnit: "km", confidence: 1 },
    });
    const fix = detectCorrection(s, 2, AT);
    expect(fix).toMatchObject({ kind: "unit", basis: "consensus" });
    // The factor is the mile conversion, to the precision the corrector keeps.
    expect(fix!.factor).toBeCloseTo(1.609344, 4);
    // The corrected value should be close to 40 km.
    expect(fix!.value).toBeCloseTo(40.2, 0);
  });

  it("treats two posts from the same outlet as one source, not independent consensus", () => {
    // Same outlet "Rybar" with two different sourceIds — they should not count as two independent
    // agreeing sources against the third.
    const s = range(
      point(40, "km", "Rybar", { sourceId: "rybar|1" }),
      point(40, "km", "Rybar", { sourceId: "rybar|2" }),
      point(40_000, "km", "TWZ"),
    );
    const fix = detectCorrection(s, 2, AT);
    // Only one distinct source agrees (both Rybar posts are the same outlet), so consensus cannot
    // form against TWZ: the finding must not rest on the other sources agreeing.
    expect(fix?.basis).not.toBe("consensus");
    // It still falls to the bounds, which do not care who said what: 40 000 km is out of range
    // and the metre slip lands inside it.
    expect(fix).toMatchObject({ kind: "unit", basis: "bounds", value: 40 });
  });

  it("does not flag a range claim as a unit slip", () => {
    // A range "80-120 km" stored with canonical value 100 should not be flagged.
    const rangeSpec: SpecAttribute = {
      key: "range_max",
      label: "Range",
      unit: "km",
      semantic: "range.max",
      canonicalUnit: "km",
      discoveredBy: "ai",
      claims: [
        point(100, "km", "a"),
        point(102, "km", "b"),
        {
          value: "80-120",
          raw: "80-120 km",
          source: "c",
          date: "2026-10-01T00:00:00.000Z",
          normalized: {
            raw: "80-120 km",
            canonicalValue: 100,
            canonicalUnit: "km",
            confidence: 0.8,
            range: { min: 80, max: 120, qualifier: "range" },
          },
        },
      ],
    };
    // The range claim's canonical value (100) is close to the others; no correction needed.
    expect(detectCorrection(rangeSpec, 2, AT)).toBeUndefined();
  });

  it("does not flag valid C-UAS/SHORAD engagement ceilings", () => {
    // A SHORAD system with 15 km engagement ceiling is valid.
    const ceiling = spec("altitude.max", "km", [point(15, "km", "a"), point(15, "km", "b")]);
    expect(detectCorrection(ceiling, 0, AT)).toBeUndefined();
    expect(detectCorrection(ceiling, 1, AT)).toBeUndefined();
  });

  it("does not flag valid high-altitude HALE figures", () => {
    // A HALE drone at 20 km service ceiling is within bounds.
    const hale = spec("altitude.service_ceiling", "km", [
      point(20, "km", "Janes"),
      point(19.8, "km", "IISS"),
    ]);
    expect(detectCorrection(hale, 0, AT)).toBeUndefined();
    expect(detectCorrection(hale, 1, AT)).toBeUndefined();
  });

  it("proposes the metre slip for an altitude too high to be real", () => {
    // 50 km altitude is above the 35 km maximum bound for any unmanned system. A reading that
    // far out is the metre slip the module documents: ÷1000 lands inside the range, so the
    // finding is a unit slip (50 m), not a bare "implausible".
    const absurd = spec("altitude.max", "km", [point(50, "km", "X")]);
    expect(detectCorrection(absurd, 0, AT)).toMatchObject({
      kind: "unit",
      basis: "bounds",
      value: 0.05,
      factor: 0.001,
    });
  });

  it("handles a knots-vs-km/h slip via the 1.852 factor", () => {
    // Two sources say 200 km/h, one says 108 (knots → 200 km/h).
    const s = spec("speed.max", "km/h", [
      point(200, "km/h", "a"),
      point(198, "km/h", "b"),
      point(108, "km/h", "c"),
    ]);
    const fix = detectCorrection(s, 2, AT);
    expect(fix).toMatchObject({ kind: "unit", basis: "consensus" });
    expect(fix!.value).toBeCloseTo(200, 0);
  });
});
