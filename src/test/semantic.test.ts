import { describe, expect, it } from "vitest";
import { semanticKeyFor, canonicalUnitForSemantic } from "@/entities/normalization/semantic";

describe("semanticKeyFor", () => {
  it("keeps a minimum apart from the maximum: _min is minutes only after a time word", () => {
    expect(semanticKeyFor("altitude_min")).toBe("altitude_min");
    expect(semanticKeyFor("speed_min")).toBe("speed_min");
    expect(semanticKeyFor("weight_min")).toBe("weight_min");
    expect(semanticKeyFor("target_altitude_min")).toBe("altitude.target_min");
    expect(semanticKeyFor("endurance_min")).toBe("endurance.flight");
    expect(semanticKeyFor("flight_time_min")).toBe("endurance.flight");
  });

  it("maps range_min to range.min", () => {
    expect(semanticKeyFor("range_min", "Минимальная дальность")).toBe("range.min");
  });

  it("maps range_max to range.max", () => {
    expect(semanticKeyFor("range_max", "Максимальная дальность")).toBe("range.max");
  });

  it("maps warhead_max to payload.warhead", () => {
    expect(semanticKeyFor("warhead_max", "Масса боевой части (максимум)")).toBe("payload.warhead");
  });

  it("maps warhead to payload.warhead", () => {
    expect(semanticKeyFor("warhead", "Warhead mass")).toBe("payload.warhead");
  });

  it("keeps cost.unit semantic for unit_cost", () => {
    expect(semanticKeyFor("unit_cost", "Unit Cost / Price")).toBe("cost.unit");
  });
});

describe("canonicalUnitForSemantic", () => {
  it("returns km for range.min", () => {
    expect(canonicalUnitForSemantic("range.min")).toBe("km");
  });

  it("returns kg for payload.warhead", () => {
    expect(canonicalUnitForSemantic("payload.warhead")).toBe("kg");
  });

  it("returns undefined for cost.unit", () => {
    expect(canonicalUnitForSemantic("cost.unit")).toBeUndefined();
  });
});
