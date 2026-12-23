// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { Drone } from "@/entities/drone/types";
import { segmentStatus, spectrumEntries } from "@/entities/normalization/spectrum-bands";
import { SpectrumChart } from "@/features/spectrum/spectrum-chart";
import { unplottedLabel, unplottedSystems } from "@/features/spectrum/unplotted";

afterEach(cleanup);

const drone = (id: string, name: string, rf: Drone["rf"]): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "RU",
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
  }) as Drone;

// The shape of the live entry Geran: an anti-jam antenna with no frequency, and links with none.
const geran = drone("geran", "Geran", [
  { band: "CRPA", role: "antijam", protocols: ["crpa"], confidence: 0.7 },
  { band: "GPS", role: "gnss" },
  { band: "3G", role: "unknown" },
  { band: "LTE", role: "unknown" },
  { band: "Starlink", role: "unknown" },
]);
const kometa = drone("kometa", "Kometa", [
  { band: "CRPA", role: "antijam" },
  { band: "L1", role: "gnss", freqMHz: [1575, 1576] },
]);
const shielded = drone("shielded", "Shielded", [
  { band: "L1 nulling", role: "antijam", freqMHz: [1559, 1610] },
]);
const elsewhere = drone("elsewhere", "Elsewhere", [
  { band: "2.4 GHz filter", role: "antijam", freqMHz: [2400, 2480] },
]);

const gnssSegment = (drones: Drone[]) =>
  segmentStatus(spectrumEntries(drones)).find((s) => s.segment.id === "gnss")!;

describe("GNSS anti-jam protection", () => {
  it("lists an entry whose anti-jam row has no frequency", () => {
    const names = gnssSegment([geran, kometa]).protection.map((p) => p.system);
    expect(names).toEqual(expect.arrayContaining(["Geran", "Kometa"]));
  });

  it("still lists one whose anti-jam row has a frequency inside GNSS", () => {
    expect(gnssSegment([shielded]).protection.map((p) => p.system)).toEqual(["Shielded"]);
  });

  it("does not count a frequency-bearing anti-jam row for another band as GNSS protection", () => {
    expect(gnssSegment([elsewhere]).protection).toEqual([]);
    const s24 = segmentStatus(spectrumEntries([elsewhere])).find((s) => s.segment.id === "s")!;
    expect(s24.protection.map((p) => p.system)).toEqual(["Elsewhere"]);
  });

  it("does not list a system with no anti-jam row", () => {
    const plain = drone("plain", "Plain", [{ band: "L1", role: "gnss", freqMHz: [1575, 1576] }]);
    expect(gnssSegment([plain]).protection).toEqual([]);
  });

  it("is not drawn on the chart without a frequency: the chart keeps what it can place", () => {
    render(<SpectrumChart entries={spectrumEntries([geran])} />);
    expect(screen.queryByRole("img", { name: /anti-jam protection/i })).toBeNull();
    expect(screen.queryByRole("img", { name: /Geran/ })).toBeNull();
  });

  it("draws the shield for a row that has a frequency in GNSS", () => {
    render(<SpectrumChart entries={spectrumEntries([geran, shielded])} />);
    const shield = screen.getByRole("img", { name: /anti-jam protection: Shielded/i });
    expect(shield).toBeInTheDocument();
    expect(shield.getAttribute("aria-label")).not.toMatch(/Geran/);
  });
});

describe("not on the chart", () => {
  it("is one entry per system, never one per stored row", () => {
    const list = unplottedSystems(spectrumEntries([geran, kometa]));
    expect(list.map((s) => s.systemId)).toEqual(["geran", "kometa"]);
  });

  it("counts links and names the antenna apart", () => {
    const [g, k] = unplottedSystems(spectrumEntries([geran, kometa]));
    expect(g).toMatchObject({ system: "Geran", bands: 4, ownLinks: true, antijam: true });
    expect(k).toMatchObject({ system: "Kometa", bands: 0, antijam: true });
    expect(unplottedLabel(g!)).toBe("Geran: 4 links without a frequency, anti-jam antenna");
    expect(unplottedLabel(k!)).toBe("Kometa: anti-jam antenna");
  });

  it("says one link in the singular and carries no multiplier", () => {
    const one = drone("one", "One", [{ band: "LTE", role: "unknown" }]);
    const label = unplottedLabel(unplottedSystems(spectrumEntries([one]))[0]!);
    expect(label).toBe("One: 1 link without a frequency");
    expect(label).not.toMatch(/×/);
  });

  it("leaves out rows that have a frequency", () => {
    expect(unplottedSystems(spectrumEntries([shielded]))).toEqual([]);
  });
});
