import { describe, expect, it } from "vitest";
import { suggestedFor, suggestedPairs } from "@/entities/drone/comparison-pairs";
import { comparisonSummary, compareSystems } from "@/entities/drone/spec-difference";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { threatConclusion } from "@/features/counterparts/ew-conclusion";
import { findSystems } from "@/features/counterparts/find-systems";

let n = 0;
const claim = (value: string, over: Partial<SpecClaim> = {}): SpecClaim =>
  ({
    id: `c${++n}`,
    value,
    source: `Outlet ${n}`,
    sourceUrl: `https://example.test/${n}`,
    at: "2026-12-01T00:00:00.000Z",
    confidence: 0.9,
    verification: { state: "verified" },
    ...over,
  }) as SpecClaim;
const spec = (key: string, label: string, ...claims: SpecClaim[]): SpecAttribute => ({
  key,
  label,
  claims,
  discoveredBy: "ai",
});
const drone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});

describe("the difference between two systems", () => {
  const a = drone("Alpha", {
    specs: [
      spec("max_range", "Range", claim("150 km")),
      spec("max_speed", "Max speed", claim("100 km/h"), claim("400 km/h")),
      spec("payload_capacity", "Payload", claim("5 kg")),
      spec("wingspan", "Wingspan", claim("3 m")),
    ],
  });
  const b = drone("Bravo", {
    specs: [
      spec("max_range", "Range", claim("100000 m")),
      spec("max_speed", "Max speed", claim("120 km/h")),
      spec("payload_capacity", "Payload", claim("10 kg")),
      spec("endurance", "Endurance", claim("2 h")),
    ],
  });
  const c = compareSystems(a, b);
  const of = (semantic: string) => c.shared.find((r) => r.semantic === semantic)!;

  it("is computed in one unit, whatever unit the reports used", () => {
    expect(of("range.max").difference).toEqual({ leads: "a", more: 0.5 });
  });

  it("is not computed where the sources disagree, and the row says so", () => {
    expect(of("speed.max").difference).toBeUndefined();
    expect(of("speed.max").why).toBe("disputed");
  });

  it("puts what only one of them has apart", () => {
    expect(c.oneSided.map((o) => [o.label, o.side])).toEqual([
      ["Wingspan", "a"],
      ["Endurance", "b"],
    ]);
  });

  it("is summed up in one sentence with what it rests on", () => {
    const s = comparisonSummary(c, { a: "Alpha", b: "Bravo" });
    expect(s.conclusion).toBe("Alpha reaches farther; Bravo carries more.");
    expect(s.basis).toBe("Based on 2 shared measures, all confirmed on both sides.");
  });

  it("shows a figure without a unit as reported, and says that none states the unit", () => {
    const bare = drone("Bare", {
      specs: [spec("max_range", "Range", claim("", { value: 200, unit: undefined } as never))],
    });
    const row = compareSystems(a, bare).shared[0]!;
    expect(row).toMatchObject({ why: "no_unit", b: { display: "200 (unit not evidenced)" } });
  });

  it("never compares a rejected claim", () => {
    const wrong = spec(
      "max_range",
      "Range",
      claim("900 km", { verification: { state: "rejected" } } as never),
    );
    const none = compareSystems(a, drone("C", { specs: [wrong] }));
    expect(none.shared).toEqual([]);
    expect(comparisonSummary(none, { a: "Alpha", b: "C" }).conclusion).toMatch(/no measure/);
  });
});

describe("what to compare with", () => {
  const jammer = drone("Jammer", {
    scope: "counter_uas",
    rf: [{ role: "unknown", band: "Jammer 900 MHz", freqMHz: [860, 930] }],
  });
  const linked = drone("Linked", {
    rf: [{ role: "uplink", band: "900 MHz", freqMHz: [902, 928] }],
  });
  const silent = drone("Silent");

  it("suggests a drone against the jammer that reaches its link", () => {
    const pairs = suggestedPairs([silent, linked, jammer]);
    expect(pairs.map((p) => [p.a.id, p.b.id, p.why])).toEqual([["Linked", "Jammer", "counters"]]);
  });

  it("takes the recorded counterpart first, and never the system itself", () => {
    const known = drone("Known", { counterpartIds: ["Silent"] });
    expect(suggestedFor(known, [jammer, known, silent])?.id).toBe("Silent");
    expect(suggestedFor(silent, [silent])).toBeUndefined();
  });

  it("passes over a recorded counterpart that has nothing to compare with", () => {
    const range = (km: string) => [spec("max_range", "Range", claim(km))];
    const known = drone("Known", { counterpartIds: ["Silent"], specs: range("100 km") });
    const other = drone("Other", { specs: range("150 km") });
    expect(suggestedFor(known, [known, silent, other])?.id).toBe("Other");
  });

  it("takes a plain band on a jammer for its jamming", () => {
    const pod = drone("Band Jammer", {
      scope: "counter_uas",
      rf: [{ role: "unknown", band: "860 to 930 MHz", freqMHz: [860, 930] }],
    });
    expect(threatConclusion(linked, pod)?.text).toMatch(/^Band Jammer can jam 1/);
  });

  it("concludes from the checks, and says nothing without any", () => {
    expect(threatConclusion(linked, jammer)?.text).toBe("Jammer can jam 1 of Linked's 1 link.");
    expect(threatConclusion(linked, jammer)?.basis).toContain("1 jammer, 1 with a frequency");
    expect(threatConclusion(jammer, linked)).toBeUndefined();
  });
});

describe("finding a system by name", () => {
  it("takes any of its names, and those that start with what was typed first", () => {
    const all = [
      drone("Super Lancet"),
      drone("Lancet-3", { cyrillic: "Ланцет-3" }),
      drone("Orlan"),
    ];
    expect(findSystems(all, "lancet").map((d) => d.id)).toEqual(["Lancet-3", "Super Lancet"]);
    expect(findSystems(all, "ланц").map((d) => d.id)).toEqual(["Lancet-3"]);
    expect(findSystems(all, " ")).toEqual([]);
  });
});
