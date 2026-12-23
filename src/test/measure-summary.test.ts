import { describe, expect, it } from "vitest";
import { medianOnLogScale } from "@/entities/drone/consensus";
import { mappingDoubt, measures, measureSections } from "@/entities/drone/measure-summary";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import {
  confirmedShare,
  filterMeasures,
  nextSort,
  sortMeasures,
} from "@/features/dynamic-specs/measure-list";

const spec = (key: string, value: number | string, unit = "km"): SpecAttribute => ({
  key,
  label: key,
  unit,
  discoveredBy: "ai",
  claims: [
    {
      value,
      ...(typeof value === "number"
        ? { raw: `${value} ${unit}`, sourceUnit: unit, sourceUnitBasis: "value_text" as const }
        : {}),
      source: "Outlet A · https://a.example/1",
      date: "2026-12-19T08:00:00.000Z",
    },
  ],
});
const drone = (id: string, ...specs: SpecAttribute[]) =>
  ({ id, name: id.toUpperCase(), aliases: [], specs }) as unknown as Drone;
const find = (rows: ReturnType<typeof measures>, semantic: string) =>
  rows.find((m) => m.semantic === semantic)!;

describe("a measure across systems", () => {
  it("names the systems with the lowest and the highest figure", () => {
    const m = find(
      measures([
        drone("a", spec("range_max", 40)),
        drone("b", spec("range_max", 2000)),
        drone("c", spec("range_max", 300)),
      ]),
      "range.max",
    );
    expect(m.lowest).toMatchObject({ id: "a", name: "A" });
    expect(m.highest).toMatchObject({ id: "b", name: "B" });
    expect(m.span).toMatchObject({ min: 40, median: 300, max: 2000, systems: 3 });
  });

  it("reads keys that mean the same as one measure, and says what each key covers", () => {
    const m = find(
      measures([drone("a", spec("range_max", 40)), drone("b", spec("max_range", 50))]),
      "range.max",
    );
    expect(m.systems).toBe(2);
    expect(m.keys.map((k) => [k.key, k.systems])).toEqual([
      ["max_range", 1],
      ["range_max", 1],
    ]);
  });

  it("files measures under the dossier's headings", () => {
    const labels = measureSections(
      measures([drone("a", spec("range_max", 40), spec("odd_thing", "yes", ""))]),
    ).map((g) => g.label);
    expect(labels).toEqual(["Performance", "Programme and other"]);
  });
});

describe("the spread line's scale", () => {
  it("puts the median by its logarithm, so ten between one and a hundred is in the middle", () => {
    expect(medianOnLogScale({ min: 1, floor: 1, median: 10, max: 100 })).toEqual({
      at: 0.5,
      fromZero: false,
    });
  });

  it("starts at the lowest figure above zero when some are zero or below, and says so", () => {
    expect(medianOnLogScale({ min: -40, floor: 1, median: 10, max: 100 })).toEqual({
      at: 0.5,
      fromZero: true,
    });
    expect(medianOnLogScale({ min: -40, floor: 1, median: -3, max: 100 })?.at).toBe(0);
  });

  it("has nothing to draw without two different figures above zero", () => {
    expect(medianOnLogScale({ min: 5, floor: 5, median: 5, max: 5 })).toBeUndefined();
    expect(medianOnLogScale({ min: -5, median: -4, max: 0 })).toBeUndefined();
  });
});

describe("a key that does not look like its measure", () => {
  it.each([
    ["development_time", "endurance.flight"],
    ["max_depth", "speed.dive"],
    ["depth", "speed.dive"],
    ["engagement_range_min", "range.engagement"],
    ["target_altitude_min", "altitude.target_max"],
  ])("%s under %s is marked", (key, semantic) => {
    expect(mappingDoubt(key, semantic)).toBeTruthy();
  });

  it.each([
    ["beam", "dimension.width"],
    ["gun_caliber", "dimension.caliber"],
    ["mtow", "weight.max_takeoff"],
    ["quantity", "endurance.flight"],
    ["max_range", "range.max"],
  ])("%s under %s is not", (key, semantic) => {
    expect(mappingDoubt(key, semantic)).toBeUndefined();
  });
});

describe("the attribute list", () => {
  const rows = measures([
    drone("a", spec("range_max", 40), spec("note", "text", "")),
    drone("shahed", spec("range_max", 2000)),
    drone("c", spec("speed_max", 100, "km/h")),
  ]);

  it("is found by a key or by the system at either end", () => {
    expect(filterMeasures(rows, "range_max").map((m) => m.semantic)).toEqual(["range.max"]);
    expect(filterMeasures(rows, "shahed").map((m) => m.semantic)).toEqual(["range.max"]);
  });

  it("puts text last when sorted by median, in both directions", () => {
    for (const direction of ["asc", "desc"] as const)
      expect(sortMeasures(rows, { key: "median", direction }).at(-1)?.span).toBeUndefined();
  });

  it("has a confirmed share only for figures", () => {
    expect(confirmedShare(find(rows, "range.max"))).toBeGreaterThanOrEqual(0);
    expect(confirmedShare(rows.find((m) => !m.span)!)).toBeUndefined();
  });

  it("turns a repeated sort around, and starts a new one with most first", () => {
    expect(nextSort({ key: "systems", direction: "desc" }, "systems").direction).toBe("asc");
    expect(nextSort({ key: "systems", direction: "desc" }, "median").direction).toBe("desc");
    expect(nextSort({ key: "systems", direction: "desc" }, "label").direction).toBe("asc");
  });
});
