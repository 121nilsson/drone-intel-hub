import { describe, expect, it } from "vitest";
import type {
  Drone,
  ExtractedSpec,
  Extraction,
  SpecAttribute,
  SpecClaim,
} from "@/entities/drone/types";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import { unitCheck } from "@/entities/drone/verification-measure";
import { normalizeExtraction } from "@/entities/normalization/apply";
import { claimSourceUnit, sourceUnitFor } from "@/entities/normalization/claim-source-unit";
import { normalizeQuantity } from "@/entities/normalization/units";

const claim = (over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: "c1",
  value: 105,
  source: "Outlet · https://example.test/post",
  date: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("claimSourceUnit", () => {
  it("reads a unit the value text states", () => {
    expect(claimSourceUnit(claim({ value: "105 lbs", raw: "105 lbs" }))).toEqual({
      unit: "lb",
      basis: "value_text",
    });
  });

  it("reads a unit beside the figure in the quote", () => {
    expect(claimSourceUnit(claim({ evidence: "payload of 105 kg" }))).toEqual({
      unit: "kg",
      basis: "quote",
    });
  });

  it("does not take a unit further along the quote for the figure's", () => {
    expect(claimSourceUnit(claim({ evidence: "105 people flew 40 kg" }))).toEqual({
      basis: "unknown",
    });
  });

  it("keeps an extractor unit the text neither confirms nor contradicts as unverified", () => {
    expect(sourceUnitFor({ value: 105, unit: "kg" })).toEqual({
      unit: "kg",
      basis: "extractor_unverified",
    });
  });

  it("is unknown for a bare figure, even when the attribute has a unit", () => {
    const spec = { unit: "kg" };
    expect(claimSourceUnit(claim(), spec)).toEqual({ basis: "unknown" });
    expect(claimSourceUnit(claim(), spec, { extractorUnitIsClaimLevel: false })).toEqual({
      basis: "unknown",
    });
  });

  it("reads the spec unit as the claim's extractor unit only when told it is claim-level", () => {
    expect(claimSourceUnit(claim(), { unit: "kg" }, { extractorUnitIsClaimLevel: true })).toEqual({
      unit: "kg",
      basis: "extractor_unverified",
    });
  });

  it("chooses no unit when the quote and the extractor disagree", () => {
    const written = sourceUnitFor({ value: 105, unit: "kg", evidence: "weighs 105 lbs" });
    expect(written.basis).toBe("conflict");
    expect(written.unit).toBeUndefined();
  });

  it("reports both units when a live check finds the disagreement", () => {
    const live = claimSourceUnit(claim({ evidence: "weighs 105 lbs", sourceUnit: "kg" }));
    expect(live.basis).toBe("conflict");
    expect(live.unit).toBeUndefined();
    expect(live.disagreement).toEqual({ extractor: "kg", evidenced: "lb", basis: "quote" });
  });

  it("uses the quote's unit when the extractor agrees with it", () => {
    expect(sourceUnitFor({ value: 105, unit: "kg", evidence: "payload of 105 kg" })).toEqual({
      unit: "kg",
      basis: "quote",
    });
  });

  it("treats kilograms and kg as the same unit", () => {
    expect(sourceUnitFor({ value: 105, unit: "kilograms", evidence: "payload of 105 kg" })).toEqual(
      { unit: "kg", basis: "quote" },
    );
    expect(sourceUnitFor({ value: 105, unit: "kg", evidence: "weighs 105 kilograms" })).toEqual({
      unit: "kg",
      basis: "quote",
    });
  });

  it("does not treat pounds and kilograms as the same unit", () => {
    expect(sourceUnitFor({ value: 105, unit: "kg", evidence: "weighs 105 lbs" }).basis).toBe(
      "conflict",
    );
  });

  it("respects a basis already on the claim", () => {
    expect(
      claimSourceUnit(
        claim({ evidence: "weighs 105 lbs", sourceUnit: "lb", sourceUnitBasis: "quote" }),
      ),
    ).toEqual({ unit: "lb", basis: "quote" });
    expect(
      claimSourceUnit(claim({ evidence: "weighs 105 lbs", sourceUnitBasis: "unknown" })),
    ).toEqual({ basis: "unknown" });
  });

  it.each([
    ["500 kilometres per hour", "km/h"],
    ["500 kilometers an hour", "km/h"],
    ["500 km per hour", "km/h"],
    ["500 км на годину", "km/h"],
    ["500 километров в час", "km/h"],
    ["500 км/час", "km/h"],
    ["500 miles an hour", "mph"],
    ["500 metres per second", "m/s"],
    ["500 nautical miles per hour", "kn"],
  ])("reads the rate in %s whole", (text, unit) => {
    const evidence = `It flies at ${text}, the maker said.`;
    expect(claimSourceUnit(claim({ value: 500, evidence, sourceUnit: unit }))).toMatchObject({
      unit,
      basis: "quote",
    });
    // The first word of a rate is a length, and confirmed an extractor that had read one.
    const length = claimSourceUnit(claim({ value: 500, evidence, sourceUnit: "km" }));
    expect(length.basis).toBe("conflict");
  });

  it.each([
    [500, "It reached a target 500 km an hour after launch.", "km"],
    [40, "They hit it at 40 km a second time.", "km"],
    [50, "Дрон пролетел 50 км за день.", "km"],
    [100, "В 100 км в час пик стояла колонна.", "km"],
    [20, "It flies 20 hours per day.", "h"],
    [12, "Працює 12 годин на добу.", "h"],
  ])(
    "does not read a length or a time and the words after it as a rate: %s, %s",
    (value, evidence, unit) => {
      expect(claimSourceUnit(claim({ value, evidence, sourceUnit: unit }))).toMatchObject({
        unit,
        basis: "quote",
      });
    },
  );

  it("confirms neither reading of a figure that can be a length or a speed", () => {
    const evidence = "Він пролетів 50 км за годину.";
    for (const sourceUnit of ["km", "km/h"])
      expect(claimSourceUnit(claim({ value: 50, evidence, sourceUnit })).basis).toBe(
        "extractor_unverified",
      );
  });

  it.each(["500 kilometres-per-hour", "a 500-kilometre-per-hour drone"])(
    "reads the hyphenated rate in %s",
    (evidence) => {
      expect(claimSourceUnit(claim({ value: 500, evidence, sourceUnit: "km/h" })).basis).toBe(
        "quote",
      );
    },
  );

  it("takes no unit from the first word of a rate it cannot read", () => {
    const evidence = "It burns 105 kg per hour at cruise.";
    expect(claimSourceUnit(claim({ evidence, sourceUnit: "kg/h" })).basis).toBe(
      "extractor_unverified",
    );
  });

  it("asks a stored conflict again, and keeps one that still is", () => {
    const stored = (evidence: string, unit: string) =>
      claimSourceUnit(
        claim({
          value: 500,
          evidence,
          sourceUnitBasis: "conflict",
          normalized: { raw: `500 ${unit}`, value: 500, unit, confidence: 1 },
        }),
      );
    expect(stored("flies at 500 kilometres per hour", "km/h")).toEqual({
      unit: "km/h",
      basis: "quote",
    });
    expect(stored("flies at 500 miles per hour", "km/h")).toMatchObject({ basis: "conflict" });
    expect(
      claimSourceUnit(claim({ evidence: "weighs 105 kg", sourceUnitBasis: "conflict" })),
    ).toEqual({ basis: "conflict" });
  });

  it.each([
    ["105 kg", "lb", "weighs 105 lbs"],
    ["300 km", "miles", "a range of 300 miles"],
    ["300 km", "nmi", "a range of 300 nautical miles"],
    ["300 km", "miles", "a range of 300"],
  ])(
    "keeps the conflict of a value that states %s under %s, also once it is stored",
    (value, unit, evidence) => {
      const written = sourceUnitFor({ value, unit, evidence });
      expect(written.basis).toBe("conflict");
      const normalized = normalizeQuantity(value)!;
      const stored = claim({ value, evidence, normalized, sourceUnitBasis: "conflict" });
      expect(claimSourceUnit(stored)).toEqual({ basis: "conflict" });
    },
  );

  it("takes back the conflict of a value whose quote states the same rate", () => {
    const value = "300 to 370 kilometers per hour";
    const normalized = normalizeQuantity(value)!;
    const stored = claim({
      value,
      evidence: `speeds ${value}`,
      normalized,
      sourceUnitBasis: "conflict",
    });
    expect(claimSourceUnit(stored).unit).toBe("km/h");
  });

  it("does not take a normalized reading built from the value as source text", () => {
    const built = claim({
      normalized: {
        raw: "105 kg",
        value: 105,
        unit: "kg",
        canonicalUnit: "kg",
        canonicalValue: 105,
        range: { qualifier: "exact", value: 105 },
        confidence: 1,
      },
    });
    expect(claimSourceUnit(built)).toEqual({ basis: "unknown" });
  });
});

describe("extraction to claim", () => {
  const extraction = (specs: ExtractedSpec[]): Extraction => ({
    aliases: [],
    operators: [],
    specs,
    rfBands: [],
    confidence: 0.8,
    rationale: "",
  });

  const drone = (): Drone => ({
    id: "test",
    name: "Test",
    domain: "Air",
    origin: "UA",
    propulsion: "electric",
    summary: "test",
    aliases: [],
    operators: [],
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  it("writes the source unit on the spec and copies it onto the claim", () => {
    const { extraction: normalized } = normalizeExtraction(
      extraction([
        {
          key: "max_payload",
          label: "Max payload",
          value: 105,
          unit: "kg",
          evidence: "payload of 105 kg",
        },
      ]),
    );
    const spec = normalized.specs[0]!;
    expect(spec).toMatchObject({ sourceUnit: "kg", sourceUnitBasis: "quote" });
    const merged = mergeSpecs(drone(), normalized.specs, "Outlet");
    expect(merged.specs[0]!.claims[0]).toMatchObject({
      sourceUnit: "kg",
      sourceUnitBasis: "quote",
    });
  });

  it("records a conflict and no unit for a figure whose quote names another unit", () => {
    const { extraction: normalized } = normalizeExtraction(
      extraction([
        {
          key: "max_payload",
          label: "Max payload",
          value: 105,
          unit: "kg",
          evidence: "weighs 105 lbs",
        },
      ]),
    );
    const merged = mergeSpecs(drone(), normalized.specs, "Outlet");
    const stored = merged.specs[0]!.claims[0]!;
    expect(stored.sourceUnitBasis).toBe("conflict");
    expect(stored.sourceUnit).toBeUndefined();
  });

  it("omits the source unit fields when the extraction has none", () => {
    const merged = mergeSpecs(
      drone(),
      [{ key: "max_payload", label: "Max payload", value: 105 }],
      "Outlet",
    );
    const stored = merged.specs[0]!.claims[0]!;
    expect(stored).not.toHaveProperty("sourceUnit");
    expect(stored).not.toHaveProperty("sourceUnitBasis");
  });
});

describe("unitCheck with a source unit conflict", () => {
  const attribute = (claims: SpecClaim[]): SpecAttribute => ({
    key: "max_payload",
    label: "Max payload",
    unit: "kg",
    canonicalUnit: "kg",
    claims,
    discoveredBy: "seed",
  });

  it("fails a claim whose extractor unit and quote disagree", () => {
    const c = claim({ evidence: "weighs 105 lbs", sourceUnit: "kg" });
    const result = unitCheck(attribute([c]), c, "2026-01-01T00:00:00.000Z");
    expect(result).toMatchObject({ kind: "unit_dimension", verdict: "fail", applicable: true });
    expect(result.detail).toBe("extractor unit and quote disagree (extractor: kg, quote: lb)");
  });

  it("fails a stored conflict", () => {
    const c = claim({ evidence: "weighs 105 lbs", sourceUnitBasis: "conflict" });
    expect(unitCheck(attribute([c]), c, "2026-01-01T00:00:00.000Z").verdict).toBe("fail");
  });

  it("does not call a bare figure with no source unit a conflict", () => {
    const c = claim();
    expect(unitCheck(attribute([c]), c, "2026-01-01T00:00:00.000Z").detail).not.toContain(
      "disagree",
    );
  });
});
