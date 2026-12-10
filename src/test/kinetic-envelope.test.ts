import { describe, expect, it } from "vitest";
import { engageable, kineticEnvelope, specValue } from "@/entities/normalization/ew-matrix";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { computeRelatedIntel, edgeFigure } from "@/shared/ui/intel-graph";

const seed = (id: string) => structuredClone(SEED_DRONES.find((d) => d.id === id)!);

const spec = (key: string, unit: string, value: number): SpecAttribute => ({
  key,
  label: key,
  unit,
  discoveredBy: "seed",
  claims: [{ id: `t:${key}`, value, source: "Test brochure", date: "2026-01-01T00:00:00.000Z" }],
});

/** An exo-atmospheric interceptor with a complete published envelope. */
const thaadLike = (): Drone => ({
  ...seed("tor-m2"),
  id: "thaad",
  name: "THAAD",
  aliases: [],
  counterpartIds: [],
  rf: [],
  specs: [
    spec("engagement_range", "km", 200),
    spec("target_altitude_max", "km", 150),
    spec("target_altitude_min", "km", 40),
    spec("target_speed_max", "km/h", 10_000),
  ],
});

/** A low-flying loitering munition with speed and ceiling recorded. */
const lancet = (): Drone => {
  const d = seed("lancet-3");
  d.counterpartIds = [];
  d.specs = [...d.specs, spec("service_ceiling", "km", 5)];
  return d;
};

describe("kinetic envelope", () => {
  it("reads a raw figure in its attribute's unit", () => {
    // Tor-M2's floor is stored as 10 under "m": 0.01 km, not 10 km.
    expect(specValue(seed("tor-m2"), "altitude.target_min")).toBeCloseTo(0.01);
  });

  it("puts a low-flying UAV outside an exo-atmospheric interceptor's floor", () => {
    const rows = kineticEnvelope(lancet(), thaadLike());
    expect(rows.find((r) => r.check === "Speed")?.verdict).toBe("in_envelope");
    expect(rows.find((r) => r.check === "Altitude")?.verdict).toBe("in_envelope");
    expect(rows.find((r) => r.check === "Floor")?.verdict).toBe("outside");
    expect(engageable(rows)).toBe(false);
  });

  it("never judges reach without positions", () => {
    const rows = kineticEnvelope(lancet(), thaadLike());
    expect(rows.find((r) => r.check === "Reach")?.verdict).toBe("unknown");
  });

  it("is engageable only when speed, ceiling and floor are all known and pass", () => {
    const rows = kineticEnvelope(lancet(), seed("tor-m2"));
    expect(rows.map((r) => [r.check, r.verdict])).toEqual([
      ["Speed", "in_envelope"],
      ["Altitude", "in_envelope"],
      ["Floor", "in_envelope"],
      ["Reach", "unknown"],
    ]);
    expect(engageable(rows)).toBe(true);
  });

  it("is not engageable when the defender records no floor", () => {
    const noFloor = thaadLike();
    noFloor.specs = noFloor.specs.filter((s) => s.key !== "target_altitude_min");
    const rows = kineticEnvelope(lancet(), noFloor);
    expect(rows.find((r) => r.check === "Floor")?.verdict).toBe("unknown");
    expect(engageable(rows)).toBe(false);
  });

  it("is not engageable when one check is outside, whatever the others say", () => {
    const slow = seed("tor-m2");
    slow.specs = slow.specs.map((s) =>
      s.key === "target_speed_max" ? spec("target_speed_max", "km/h", 100) : s,
    );
    const rows = kineticEnvelope(lancet(), slow);
    expect(rows.find((r) => r.check === "Altitude")?.verdict).toBe("in_envelope");
    expect(rows.find((r) => r.check === "Speed")?.verdict).toBe("outside");
    expect(engageable(rows)).toBe(false);
  });
});

describe("related intel for kinetic pairs", () => {
  const edgesFor = (drones: Drone[]) => computeRelatedIntel("lancet-3", drones, [], []).edges;

  it("draws no edge from a low-flying UAV to an exo-atmospheric interceptor", () => {
    const edges = edgesFor([lancet(), thaadLike()]).filter((e) => e.targetId === "thaad");
    expect(
      edges.filter((e) => e.type === "kinetic-envelope" || e.type === "ew-interaction"),
    ).toEqual([]);
  });

  it("labels an engageable pair as a computed envelope comparison, with no percentage", () => {
    const edges = edgesFor([lancet(), seed("tor-m2")]);
    const kinetic = edges.find((e) => e.type === "kinetic-envelope");
    expect(kinetic).toMatchObject({ targetId: "tor-m2" });
    expect(edges.some((e) => e.type === "ew-interaction" && e.targetId === "tor-m2")).toBe(false);
    expect(edgeFigure(kinetic!)).toBeUndefined();
  });

  it("shows a figure only for a measured band overlap", () => {
    expect(edgeFigure({ type: "rf-overlap", strength: 0.62 })).toBe("62% overlap");
    expect(edgeFigure({ type: "ew-interaction", strength: 0.9 })).toBeUndefined();
    expect(edgeFigure({ type: "counterpart", strength: 1 })).toBeUndefined();
  });
});
