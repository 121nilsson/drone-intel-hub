import { describe, expect, it } from "vitest";
import { consensus } from "@/entities/drone/consensus";
import type { Extraction, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { normalizeExtraction } from "@/entities/normalization/apply";
import { normalizeQuantity } from "@/entities/normalization/units";

const read = (raw: string, semantic?: string) =>
  normalizeQuantity(raw, semantic ? { semantic } : undefined);

describe("up to X of an attribute that is a maximum", () => {
  it("states the figure, and keeps the wording's qualifier", () => {
    const q = read("до 250 км", "range.max");
    expect(q?.canonicalValue).toBe(250);
    expect(q?.range).toEqual({ qualifier: "up_to", max: 250 });
    expect(read("up to 2 kg", "payload.capacity")?.canonicalValue).toBe(2);
    expect(read("до 150 км/год", "speed.max")?.canonicalValue).toBe(150);
  });

  it("converts the figure like a point", () => {
    expect(read("up to 150 mph", "speed.max")?.canonicalValue).toBeCloseTo(241.4, 1);
  });

  it("stays a bound on an attribute that is not a maximum, or with no attribute", () => {
    expect(read("до 5 кг", "payload.warhead")?.canonicalValue).toBeUndefined();
    expect(read("up to 150 km/h", "speed.cruise")?.canonicalValue).toBeUndefined();
    expect(read("up to 250 km")?.canonicalValue).toBeUndefined();
  });

  it("reads only 'up to' so: a floor, 'less than' and a span stay what they are", () => {
    expect(read("less than 2 kg", "payload.capacity")?.canonicalValue).toBeUndefined();
    expect(read("more than 300 km", "range.max")?.canonicalValue).toBeUndefined();
    expect(read("200–250 km", "range.max")?.canonicalValue).toBeUndefined();
  });

  it("gives a model's wording the figure the heuristic's number gets", () => {
    const extraction = {
      specs: [
        { key: "range", label: "Дальність польоту", value: "до 250 км", unit: "km" },
        { key: "range", label: "Range", value: 250, unit: "km" },
      ],
      rfBands: [],
    } as unknown as Extraction;
    const specs = normalizeExtraction(extraction).extraction.specs;
    expect(specs.map((s) => s.normalized?.canonicalValue)).toEqual([250, 250]);
  });
});

describe("a Ukrainian hour under an endurance", () => {
  it("reads 'год' as hours only where the attribute is a flight time", () => {
    expect(read("до 3 год", "endurance.flight")?.canonicalValue).toBe(180);
    expect(read("1,5 год", "endurance")?.canonicalValue).toBe(90);
    // Russian "год" is a year: anywhere else it is no unit at all.
    expect(read("3 год")).toBeUndefined();
    expect(read("3 год", "range.max")).toBeUndefined();
  });
});

describe("consensus over a stored 'up to' reading", () => {
  const claim = (value: string | number, source: string, extra: Partial<SpecClaim> = {}) =>
    ({ value, source, date: "2026-01-01T00:00:00.000Z", ...extra }) as SpecClaim;

  it("counts a bound stored before the rule as the figure it states", () => {
    const spec: SpecAttribute = {
      key: "range",
      label: "Range",
      unit: "km",
      discoveredBy: "ai",
      claims: [
        claim("до 250 км", "a", {
          // A reading stored before the rule: a bound with no point.
          normalized: {
            raw: "до 250 км",
            unit: "km",
            canonicalUnit: "km",
            range: { qualifier: "up_to", max: 250 },
            confidence: 1,
          },
        }),
        claim(250, "b", { evidence: "250 km" }),
      ],
    };
    const c = consensus(spec);
    expect(c.display).toBe("250 km");
    expect(c.disputed).toBeFalsy();
  });

  it("keeps a bound on an attribute that is not a maximum", () => {
    const spec: SpecAttribute = {
      key: "warhead",
      label: "Warhead",
      unit: "kg",
      discoveredBy: "ai",
      claims: [claim("до 5 кг", "a")],
    };
    expect(consensus(spec).display).toBe("≤5 kg");
  });
});
