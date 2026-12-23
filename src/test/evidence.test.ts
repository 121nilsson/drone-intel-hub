import { describe, expect, it } from "vitest";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { grouped } from "@/shared/ui/format";

const spec = (
  key: string,
  semantic: string,
  unit: string,
  state?: "verified" | "uncertain" | "rejected",
  value: number | string = 100,
): SpecAttribute => ({
  key,
  label: key,
  semantic,
  unit,
  canonicalUnit: unit,
  discoveredBy: "ai",
  claims: [
    {
      value,
      raw: `${value} ${unit}`,
      sourceUnit: unit,
      sourceUnitBasis: "value_text",
      source: "A · https://a.example",
      date: "2026-12-01T00:00:00.000Z",
      ...(state ? { verification: { state, checks: [] } } : {}),
    } as unknown as SpecClaim,
  ],
});

describe("how much of a system is confirmed", () => {
  it("counts the measures with a figure and those a check vouches for", () => {
    const e = evidenceOf({
      specs: [
        spec("range", "range.max", "km", "verified"),
        spec("speed", "speed.max", "km/h", "uncertain"),
      ],
    });
    expect(e).toEqual({ figures: 2, confirmed: 1, level: "confirmed" });
    expect(evidenceText(e)).toBe("1 of 2 confirmed");
  });

  it("does not call a figure nothing has checked confirmed", () => {
    expect(evidenceOf({ specs: [spec("range", "range.max", "km")] }).level).toBe("unconfirmed");
  });

  it("counts a measure held under two keys once", () => {
    const e = evidenceOf({
      specs: [
        spec("range", "range.max", "km", "uncertain"),
        spec("range_max", "range.max", "km", "verified", 120),
      ],
    });
    expect(e).toMatchObject({ figures: 1, confirmed: 1 });
  });

  it("leaves out rejected claims, prices and bare words", () => {
    const e = evidenceOf({
      specs: [
        spec("range", "range.max", "km", "rejected"),
        spec("price", "cost.unit", "USD", "verified"),
        spec("speed", "speed.max", "", "verified", "fast"),
      ],
    });
    expect(e).toEqual({ figures: 0, confirmed: 0, level: "none" });
    expect(evidenceText(e)).toBe("no figure");
  });
});

describe("a figure in a list", () => {
  it("separates thousands when a unit follows, and leaves years and decimals alone", () => {
    expect(grouped("10186 km")).toBe("10,186 km");
    expect(grouped("1500–2500 km")).toBe("1,500–2,500 km");
    expect(grouped("2027")).toBe("2027");
    expect(grouped("0.12345 kg")).toBe("0.12345 kg");
    expect(grouped("$1200")).toBe("$1200");
  });
});
