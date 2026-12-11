import { describe, expect, it } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import {
  accuracyStandings,
  outletAccuracy,
  wilsonLowerBound,
} from "@/entities/source/outlet-accuracy";
import { outletKey } from "@/entities/source/outlet-record";

type Row = [number, string, string?, Partial<SpecClaim>?];

let n = 0;
/** One drone with one range spec; every row is a report of its own post: [km, outlet, date]. */
const drone = (rows: Row[]): Drone => {
  const id = `d${n++}`;
  const spec: SpecAttribute = {
    key: "range",
    label: "Range",
    unit: "km",
    discoveredBy: "ai",
    claims: rows.map(([value, source, date = "2026-03-01", extra], i): SpecClaim => ({
      value,
      source,
      sourceId: `${source}|${id}-${i}`,
      date: `${date}T00:00:00.000Z`,
      // A figure is placed in time by its post's publication date, never by when it was read.
      publishedAt: `${date}T00:00:00.000Z`,
      evidence: `${value} km`,
      ...extra,
    })),
  };
  return { id, specs: [spec] } as unknown as Drone;
};
const key = (name: string) => outletKey(name);
/** `count` drones where `who` says `figure` and two other outlets say 100. */
const many = (who: string, figure: number, count: number) =>
  Array.from({ length: count }, () =>
    drone([
      [figure, who],
      [100, "Alpha"],
      [100, "Bravo"],
    ]),
  );

describe("wilsonLowerBound", () => {
  it("is conservative on small samples and rises with evidence", () => {
    expect(wilsonLowerBound(10, 10)).toBeCloseTo(0.722, 2);
    expect(wilsonLowerBound(50, 50)).toBeGreaterThan(wilsonLowerBound(10, 10));
    expect(wilsonLowerBound(0, 0)).toBe(0);
  });
});

describe("outletAccuracy", () => {
  it("gives an outlet under 10 judged claims no accuracy, only its count", () => {
    const a = outletAccuracy(many("Charlie", 100, 9)).get(key("Charlie"))!;
    expect(a).toMatchObject({ held: 9, outlier: 0, judged: 9 });
    expect(a.accuracy).toBeUndefined();
    expect(a.lowerBound).toBeUndefined();
  });

  it("gives accuracy with a lower bound from 10 judged claims", () => {
    const a = outletAccuracy([...many("Charlie", 100, 8), ...many("Charlie", 900, 2)]).get(
      key("Charlie"),
    )!;
    expect(a).toMatchObject({ held: 8, outlier: 2, judged: 10, accuracy: 0.8 });
    expect(a.lowerBound).toBeLessThan(0.8);
    expect(accuracyStandings(new Map([[a.key, a]])).get(a.key)).toEqual({
      judged: 10,
      lowerBound: a.lowerBound,
    });
  });

  it("calls a figure an outlier only against two other independent sources that agree", () => {
    const against = (rows: Row[]) => outletAccuracy([drone(rows)]).get(key("Charlie"));
    expect(
      against([
        [900, "Charlie"],
        [100, "Alpha"],
        [100, "Bravo"],
      ]),
    ).toMatchObject({ outlier: 1, held: 0 });
    // One voice against it is not enough.
    expect(
      against([
        [900, "Charlie"],
        [100, "Alpha"],
      ]),
    ).toBeUndefined();
    // Two voices that disagree with each other settle nothing.
    expect(
      against([
        [900, "Charlie"],
        [100, "Alpha"],
        [500, "Bravo"],
      ]),
    ).toBeUndefined();
    // Two feeds of one outlet are one voice.
    expect(
      against([
        [900, "Charlie"],
        [100, "Alpha (War)"],
        [100, "Alpha (Main)"],
      ]),
    ).toBeUndefined();
  });

  it("counts a contradiction-check outlier and an analyst rejection as outliers", () => {
    const adjudicated = {
      adjudication: { verdict: "outlier" as const, confidence: 0.9, at: "2026-03-02T00:00:00Z" },
    };
    const rejected = {
      review: {
        verdict: "rejected" as const,
        issue: "value" as const,
        at: "2026-03-02",
        by: "analyst" as const,
      },
    };
    const a = outletAccuracy([
      drone([
        [100, "Charlie", "2026-03-01", adjudicated],
        [100, "Alpha"],
        [100, "Bravo"],
      ]),
      drone([
        [100, "Charlie", "2026-03-01", rejected as Partial<SpecClaim>],
        [100, "Alpha"],
        [100, "Bravo"],
      ]),
    ]).get(key("Charlie"))!;
    expect(a).toMatchObject({ outlier: 2, held: 0 });
  });

  it("counts a unit correction apart, not as an outlier", () => {
    const slip = {
      autoCorrection: {
        kind: "unit" as const,
        basis: "consensus" as const,
        value: 100,
        unit: "km",
        factor: 0.001,
        applied: true,
        at: "2026-03-02T00:00:00Z",
      },
    };
    const a = outletAccuracy([
      drone([
        [100000, "Charlie", "2026-03-01", slip],
        [100, "Alpha"],
        [100, "Bravo"],
      ]),
    ]).get(key("Charlie"))!;
    expect(a).toMatchObject({ corrected: 1, outlier: 0, held: 0, judged: 0 });
  });

  it("does not call the earlier figure of a step change an outlier", () => {
    const stepped = drone([
      [1000, "Echo", "2024-01-10"],
      [1000, "Foxtrot", "2024-02-10"],
      [1000, "Golf", "2024-03-10"],
      [3000, "Hotel", "2026-02-10"],
      [3100, "India", "2026-03-05"],
    ]);
    const acc = outletAccuracy([stepped]);
    for (const outlet of ["Echo", "Foxtrot", "Golf"])
      expect(acc.get(key(outlet))).toMatchObject({ held: 1, outlier: 0 });
    // The later regime has one other source each, which is too few to judge.
    expect(acc.get(key("Hotel"))).toBeUndefined();
  });

  it("leaves out reference and analyst claims and merged-away entries", () => {
    const d = drone([
      [900, "Analyst"],
      [100, "Alpha"],
      [100, "Bravo"],
    ]);
    d.specs[0]!.claims[0] = {
      ...d.specs[0]!.claims[0]!,
      sourceId: undefined,
    } as unknown as SpecClaim;
    expect(outletAccuracy([d]).size).toBe(0);
    const merged = {
      ...drone([
        [900, "Charlie"],
        [100, "Alpha"],
        [100, "Bravo"],
      ]),
      mergedInto: "x",
    };
    expect(outletAccuracy([merged as Drone]).size).toBe(0);
  });
});
