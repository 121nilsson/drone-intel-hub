// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { SpectrumEntry } from "@/entities/normalization/spectrum-bands";
import { SpectrumChart } from "@/features/spectrum/spectrum-chart";
import { bandGroups, entriesAt, overlapping } from "@/features/spectrum/spectrum-overlap";
import { bandColumns, chartDomain } from "@/features/spectrum/spectrum-scale";

afterEach(cleanup);

const entry = (over: Partial<SpectrumEntry> = {}): SpectrumEntry => ({
  systemId: "alpha",
  system: "Alpha",
  kind: "link",
  label: "2.4 GHz",
  role: "uplink",
  freqMHz: [2400, 2450],
  ...over,
});

const noFrequency: SpectrumEntry = {
  systemId: "unknown",
  system: "Unknown",
  kind: "link",
  label: "unrecorded",
  role: "unknown",
};

describe("SpectrumChart", () => {
  it("draws one labelled span per plottable entry", () => {
    render(
      <SpectrumChart
        entries={[
          entry(),
          entry({ systemId: "bravo", system: "Bravo", kind: "jammer", freqMHz: [2430, 2480] }),
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: /Alpha/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Bravo/ })).toBeInTheDocument();
  });

  it("leaves fiber and frequency-less entries off the chart", () => {
    render(<SpectrumChart entries={[entry({ system: "Fiber", fiber: true }), noFrequency]} />);
    expect(screen.queryByRole("img", { name: /Fiber/ })).toBeNull();
    expect(screen.queryByRole("img", { name: /Unknown/ })).toBeNull();
    expect(screen.getByText("No frequency data to plot.")).toBeInTheDocument();
  });

  it("reports the system when a span is activated", () => {
    const onSelect = vi.fn();
    render(<SpectrumChart entries={[entry()]} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /Alpha/ }));
    expect(onSelect).toHaveBeenCalledWith("alpha");
  });

  it("draws anti-jam as a shield over GNSS, not as a span", () => {
    render(
      <SpectrumChart
        entries={[
          entry({ systemId: "shield", system: "Shielded", kind: "antijam", freqMHz: [1559, 1610] }),
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: /anti-jam protection: Shielded/i })).toBeInTheDocument();
  });

  it("labels the lanes in a legend", () => {
    render(<SpectrumChart entries={[entry()]} />);
    expect(screen.getByText("Drone links")).toBeInTheDocument();
    expect(screen.getByText("Jammers")).toBeInTheDocument();
    expect(screen.getByText("GNSS 1.5–1.6 GHz")).toBeInTheDocument();
  });

  it("draws a band named without a frequency as one box with its systems, by use", () => {
    const named = (id: string, over: Partial<SpectrumEntry> = {}) =>
      entry({
        systemId: id,
        system: id,
        kind: "radar",
        freqMHz: undefined!,
        ieeeBands: ["X"],
        ...over,
      });
    const onSelect = vi.fn();
    render(
      <SpectrumChart
        entries={[entry(), named("Sea Giraffe"), named("FT80"), named("Kub", { ieeeBands: ["S"] })]}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "IEEE S band, no frequency on record: Kub" }),
    );
    expect(onSelect).toHaveBeenCalledWith("Kub");
    // Several in one box: it opens their names, and each selects its system.
    fireEvent.click(
      screen.getByRole("button", {
        name: "IEEE X band, no frequency on record: Sea Giraffe, FT80",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "FT80" }));
    expect(onSelect).toHaveBeenLastCalledWith("FT80");
  });

  it("says what shares a frequency with the system in focus, and not that it disturbs it", () => {
    render(
      <SpectrumChart
        focus="alpha"
        entries={[
          entry(),
          entry({ systemId: "j", system: "Jam", kind: "jammer", freqMHz: [2430, 2480] }),
          entry({ systemId: "far", system: "Far", kind: "jammer", freqMHz: [5700, 5900] }),
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: /Jam .* shares a frequency with Alpha/ })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /Far .* shares/ })).toBeNull();
    expect(screen.getByTestId("spectrum-readout").textContent).toMatch(
      /^Alpha shares a recorded frequency with 1 jammer\. .*not on record/,
    );
  });

  it("marks a detector that goes past the window, and draws no bar for one outside it", () => {
    const { container } = render(
      <SpectrumChart
        entries={[
          entry(),
          entry({ systemId: "w", system: "Wide", kind: "detector", freqMHz: [1000, 40_000] }),
          entry({ systemId: "o", system: "Far", kind: "detector", freqMHz: [24_000, 24_000] }),
        ]}
      />,
    );
    const parts = (name: RegExp) => {
      const g = within(container).getByRole("img", { name });
      return [g.querySelectorAll("rect").length, g.querySelectorAll("path").length];
    };
    expect(parts(/^Wide/)).toEqual([1, 2]);
    expect(parts(/^Far .*outside the chart$/)).toEqual([0, 1]);
  });

  it("keeps a detector from stretching the window", () => {
    const detector = entry({ systemId: "d", kind: "detector", freqMHz: [5, 6000] });
    expect(chartDomain([entry(), detector])).toEqual([2400 / 1.15, 2450 * 1.15]);
    expect(chartDomain([detector])[0]).toBe(30);
  });

  it("pads the data's own span but stays inside the IEEE range", () => {
    expect(chartDomain([entry({ freqMHz: [2400, 2450] })])).toEqual([2400 / 1.15, 2450 * 1.15]);
    expect(chartDomain([])).toEqual([300, 18_000]);
    const [lo, hi] = chartDomain([entry({ freqMHz: [1, 100_000] })]);
    expect(lo).toBe(30);
    expect(hi).toBe(40_000);
  });
});

describe("what shares a frequency", () => {
  const jammer = entry({ systemId: "j", kind: "jammer", freqMHz: [2000, 6000] });
  const bare = entry({ systemId: "bare", kind: "jammer", ieeeBands: ["S"] });
  delete bare.freqMHz;

  it("needs a recorded frequency on both sides", () => {
    const link = entry();
    expect([...overlapping([link, jammer, bare], "alpha")]).toEqual([jammer]);
    expect(overlapping([link, jammer, bare], "bare").size).toBe(0);
  });

  it("does not count the system itself, nor its anti-jam antenna as a sender", () => {
    const own = entry({ freqMHz: [2410, 2420] });
    const shield = entry({ systemId: "s", kind: "antijam" });
    expect(overlapping([entry(), own, shield], "alpha").size).toBe(0);
  });

  it("finds a single frequency near the pointer", () => {
    const point = entry({ freqMHz: [5800, 5800] });
    expect(entriesAt([point, jammer], 5820)).toEqual([point, jammer]);
    expect(entriesAt([point, jammer], 5000)).toEqual([jammer]);
  });

  it("does not take the anti-jam antenna of the system in focus for a frequency it uses", () => {
    const antenna = entry({ kind: "antijam", freqMHz: [1560, 1610] });
    const gnssJammer = entry({ systemId: "g", kind: "jammer", freqMHz: [1570, 1610] });
    expect(overlapping([entry(), antenna, gnssJammer], "alpha").size).toBe(0);
  });

  it("leaves a named band out where the system has a frequency for the same use", () => {
    const placed = entry({ systemId: "bare", kind: "jammer", freqMHz: [2400, 2500] });
    expect(bandGroups([bare]).map((g) => [g.kind, g.band.id])).toEqual([["jammer", "S"]]);
    expect(bandGroups([bare, placed])).toEqual([]);
  });

  it("cuts the radar bands to the window", () => {
    expect(bandColumns([500, 3000]).map((b) => [b.id, b.minMHz, b.maxMHz])).toEqual([
      ["UHF", 500, 1000],
      ["L", 1000, 2000],
      ["S", 2000, 3000],
    ]);
  });
});
