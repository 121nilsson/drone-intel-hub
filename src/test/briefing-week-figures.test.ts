import { describe, expect, it } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { claimTimeIn, figureCounts, weekFigures } from "@/features/briefing/week-figures";

/** What a week's reports changed in what we know. */

const NOW = Date.parse("2026-12-22T12:00:00Z");
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const WEEK = { from: NOW - 7 * DAY, to: Infinity };
const BEFORE = { from: NOW - 14 * DAY, to: NOW - 7 * DAY };

type State = "verified" | "uncertain" | "rejected";
let n = 0;
const claim = (value: number, daysAgo: number, state: State, over: Partial<SpecClaim> = {}) => {
  n++;
  return {
    value,
    raw: `${value} km`,
    sourceUnit: "km",
    sourceUnitBasis: "value_text",
    source: `Outlet ${n} · https://o${n}.example/1`,
    sourceId: `post-${n}`,
    publishedAt: at(daysAgo),
    // Read today, whenever it was published.
    date: at(0),
    verification: { state, checks: [] },
    ...over,
  } as unknown as SpecClaim;
};
const spec = (claims: SpecClaim[], key = "range_max", label = "Range"): SpecAttribute => ({
  key,
  label,
  unit: "km",
  claims,
  discoveredBy: "ai",
});
const drone = (id: string, specs: SpecAttribute[]) =>
  ({ id, name: id, domain: "Air", specs, evolution: [] }) as unknown as Drone;
const week = (drones: Drone[], span = WEEK, posts = new Map<string, number>()) =>
  weekFigures(drones, posts, span);

describe("a figure before and after the week", () => {
  it("says first figure when there was none, and the old value when there was", () => {
    const { rows } = week([
      drone("new", [spec([claim(900, 1, "verified")])]),
      drone("known", [spec([claim(100, 30, "verified"), claim(200, 1, "verified")])]),
    ]);
    const of = (id: string) => rows.find((r) => r.drone.id === id)!;
    expect(of("new")).toMatchObject({ kind: "first", firstOfSystem: true, now: "900 km" });
    expect(of("new").was).toBeUndefined();
    expect(of("known")).toMatchObject({ kind: "changed", was: { figure: "100 km" } });
  });

  it("is placed by when the report was published, not by when it was read", () => {
    const old = drone("reread", [spec([claim(900, 40, "verified")])]);
    expect(week([old]).rows).toEqual([]);
  });

  it("counts a repeated figure, rounding included, instead of listing it", () => {
    const same = drone("a", [spec([claim(100, 30, "verified"), claim(100, 1, "verified")])]);
    const rounded = drone("b", [
      spec([claim(54.86, 30, "verified"), claim(55, 1, "verified"), claim(55, 2, "verified")]),
    ]);
    expect(week([same, rounded])).toMatchObject({ rows: [], repeated: 2 });
  });

  it("lists the same figure when a report of the week confirmed it", () => {
    const { rows } = week([
      drone("a", [spec([claim(100, 30, "uncertain"), claim(100, 1, "verified")])]),
    ]);
    expect(rows[0]).toMatchObject({
      kind: "confirmed",
      was: { unconfirmed: true },
      unconfirmed: false,
    });
  });

  it("does not call a figure confirmed that nothing has checked yet", () => {
    const unchecked = claim(900, 1, "verified");
    delete unchecked.verification;
    expect(week([drone("a", [spec([unchecked])])]).rows[0]!.unconfirmed).toBe(true);
  });

  it("never shows a rejected claim, and says how many were outside the bounds", () => {
    const impossible = claim(90_000, 1, "rejected", {
      autoCorrection: { kind: "implausible", basis: "bounds", applied: true, at: at(0) },
    });
    const { rows, leftOut } = week([drone("a", [spec([claim(900, 1, "rejected"), impossible])])]);
    expect(rows).toEqual([]);
    expect(leftOut).toMatchObject({ rejected: 2, implausible: 1 });
  });

  it("leaves out orders and prices, and counts them", () => {
    const { rows, leftOut } = week([
      drone("a", [spec([claim(20, 1, "verified")], "units_ordered", "Units ordered")]),
    ]);
    expect(rows).toEqual([]);
    expect(leftOut.notHardware).toBe(1);
  });

  it("puts confirmed before unconfirmed and an implausible figure last", () => {
    const { rows } = week([
      drone("doubted", [
        spec([
          claim(5000, 1, "verified", {
            autoCorrection: { kind: "implausible", basis: "bounds", applied: false, at: at(0) },
          }),
        ]),
      ]),
      drone("unconfirmed", [spec([claim(900, 1, "uncertain")])]),
      drone("confirmed", [spec([claim(900, 1, "verified")])]),
    ]);
    expect(rows.map((r) => r.drone.id)).toEqual(["confirmed", "unconfirmed", "doubted"]);
    expect(figureCounts(rows)).toEqual({ confirmed: 1, unconfirmed: 1 });
  });

  it("counts the week before the same way, blind to what came after it", () => {
    const d = drone("a", [spec([claim(100, 10, "verified"), claim(200, 1, "verified")])]);
    expect(week([d], BEFORE).rows).toMatchObject([{ kind: "first", now: "100 km" }]);
  });
});

describe("when a claim was reported", () => {
  const read = { date: at(0) };
  it("takes the post's time, then the claim's own publication date", () => {
    const c = { ...read, sourceId: "p", publishedAt: at(3) };
    expect(claimTimeIn(c, new Map([["p", 5]]))).toBe(5);
    expect(claimTimeIn(c, new Map())).toBe(NOW - 3 * DAY);
  });
  it("does not date one by its reading when its post is unknown", () => {
    expect(claimTimeIn({ ...read, sourceId: "gone" }, new Map())).toBeUndefined();
    expect(claimTimeIn(read, new Map())).toBe(NOW);
  });
});
