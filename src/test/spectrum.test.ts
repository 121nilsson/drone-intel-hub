import { describe, expect, it } from "vitest";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone } from "@/entities/drone/types";
import {
  fiberEntries,
  linkExposure,
  radarSystems,
  segmentStatus,
  spectrumEntries,
  unplottableEntries,
} from "@/entities/normalization/spectrum-bands";

const entries = spectrumEntries(SEED_DRONES);

const drone = (id: string, name: string, rf: Drone["rf"], over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "XX",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [],
    rf,
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-10-11T00:00:00.000Z",
    updatedAt: "2026-10-11T00:00:00.000Z",
    ...over,
  }) as Drone;

/**
 * A radar drone for the classification cases. Built here rather than taken from SEED_DRONES:
 * the Saab Giraffe 1X entry (an 8.5-10 GHz AESA) was retired from the seed as a duplicate of the
 * import-created giraffe-1x entry, and a seed-shaped fixture would make the engine's own tests
 * depend on what the seed happens to contain.
 */
const radarDrone = (): Drone =>
  drone(
    "giraffe-1x",
    "Giraffe 1X",
    [{ role: "unknown", band: "X-band radar (AESA)", freqMHz: [8500, 10000], notes: "radar" }],
    { domain: "Land", origin: "SE" },
  );

describe("spectrum engine", () => {
  it("classifies jammers and radars", () => {
    expect(entries.some((e) => e.system === "Volnorez" && e.kind === "jammer")).toBe(true);
    expect(radarSystems(entries)).toEqual(expect.arrayContaining(["Tor-M2"]));
  });
  it("puts Giraffe 1X in X-band", () => {
    const x = segmentStatus(spectrumEntries([radarDrone()])).find((s) => s.segment.id === "x")!;
    expect(x.radars.map((r) => r.system)).toContain("Giraffe 1X");
  });
  it("Geran-2 GNSS is jammed by EDM4S", () => {
    const g = SEED_DRONES.find((d) => d.id === "geran-2")!;
    const gnss = linkExposure(g, entries).find((e) => e.link.role === "gnss")!;
    expect(gnss.exposure).toBe("jammed");
    expect(gnss.by).toContain("EDM4S SkyWiper");
  });

  const seg = (drones: Drone[], id: string) =>
    segmentStatus(spectrumEntries(drones)).find((s) => s.segment.id === id)!;

  it("calls a link a gap when a jammer shares its segment but not its range", () => {
    const link = drone("u1", "Uplink", [
      { role: "uplink", band: "2.4 GHz", freqMHz: [2400, 2420] },
    ]);
    const jam = drone("j1", "Jammer", [{ role: "unknown", band: "jammer", freqMHz: [2480, 2500] }]);
    const s = seg([link, jam], "s");
    expect(s.jammers).toHaveLength(1);
    expect(s.evasionGap).toBe(true);
  });

  it("does not call a link a gap when a jammer covers its range", () => {
    const link = drone("u1", "Uplink", [
      { role: "uplink", band: "2.4 GHz", freqMHz: [2400, 2420] },
    ]);
    const jam = drone("j1", "Jammer", [{ role: "unknown", band: "jammer", freqMHz: [2400, 2420] }]);
    expect(seg([link, jam], "s").evasionGap).toBe(false);
  });

  it("names the uncovered link, not the whole segment, as a gap", () => {
    const link = drone("u1", "Uplink", [
      { role: "uplink", band: "2.4 GHz", freqMHz: [2400, 2420] },
    ]);
    const jam = drone("j1", "Jammer", [{ role: "unknown", band: "jammer", freqMHz: [2480, 2500] }]);
    const s = seg([link, jam], "s");
    expect(s.evasionGap).toBe(true);
    expect(s.linkGaps.map((l) => l.system)).toEqual(["Uplink"]);
  });

  it("separates unplottable links from fiber tethers", () => {
    const d = drone("d1", "D", [
      { role: "uplink", band: "unrecorded" },
      { role: "tether", band: "fiber optic" },
    ]);
    const list = spectrumEntries([d]);
    expect(unplottableEntries(list).map((e) => e.role)).toEqual(["uplink"]);
    expect(fiberEntries(list).map((e) => e.role)).toEqual(["tether"]);
  });

  it("merges overlapping jammer ranges so cover is not double-counted", () => {
    const a = drone("j1", "A", [{ role: "unknown", band: "jammer", freqMHz: [2400, 2450] }]);
    const b = drone("j2", "B", [{ role: "unknown", band: "jammer", freqMHz: [2440, 2500] }]);
    const s = seg([a, b], "s");
    expect(s.jammerCoverage.coveredMHz).toBeCloseTo(100);
    expect(s.jammerCoverage.fraction).toBeCloseTo(1);
    expect(s.jammerCoverage.peak).toBe(2);
  });

  it("reports disjoint jammers as partial cover with no stacking", () => {
    const a = drone("j1", "A", [{ role: "unknown", band: "jammer", freqMHz: [2400, 2420] }]);
    const b = drone("j2", "B", [{ role: "unknown", band: "jammer", freqMHz: [2480, 2500] }]);
    const s = seg([a, b], "s");
    expect(s.jammerCoverage.fraction).toBeCloseTo(0.4);
    expect(s.jammerCoverage.peak).toBe(1);
  });

  it("counts a repeated link once", () => {
    const d = drone("d1", "D", [
      { role: "uplink", band: "2.4 GHz", freqMHz: [2400, 2450] },
      { role: "uplink", band: "2.4 GHz", freqMHz: [2400, 2450] },
    ]);
    expect(spectrumEntries([d])).toHaveLength(1);
  });

  it("keeps anti-jam entries as protection instead of dropping them", () => {
    const d = drone("d1", "Shielded", [
      { role: "antijam", band: "GNSS CRPA", freqMHz: [1559, 1610] },
    ]);
    const list = spectrumEntries([d]);
    expect(list).toHaveLength(1);
    expect(list[0]!.kind).toBe("antijam");
    expect(seg([d], "gnss").protection.map((p) => p.system)).toContain("Shielded");
  });
});
