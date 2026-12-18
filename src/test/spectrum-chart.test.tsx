// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SpectrumEntry } from "@/entities/normalization/spectrum-bands";
import { SpectrumChart } from "@/features/spectrum/spectrum-chart";
import { chartDomain } from "@/features/spectrum/spectrum-scale";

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
    fireEvent.click(screen.getByRole("img", { name: /Alpha/ }));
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

  it("pads the data's own span but stays inside the IEEE range", () => {
    expect(chartDomain([entry({ freqMHz: [2400, 2450] })])).toEqual([2400 / 1.15, 2450 * 1.15]);
    expect(chartDomain([])).toEqual([300, 18_000]);
    const [lo, hi] = chartDomain([entry({ freqMHz: [1, 100_000] })]);
    expect(lo).toBe(30);
    expect(hi).toBe(40_000);
  });
});
