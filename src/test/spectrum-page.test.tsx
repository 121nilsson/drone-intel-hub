// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { SpectrumPage } from "@/features/spectrum/spectrum-page";
import { STORED_NAMES } from "./fixtures/stored-names";

const system = (name: string, rf: Drone["rf"] = []): Drone => ({
  id: name,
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
  createdAt: "",
  updatedAt: "",
});
const catalog = [
  system("Relay", [{ band: "2.4 GHz", role: "uplink", freqMHz: [2400, 2420] }]),
  system("Mid-Band Jammer", [{ band: "S", role: "unknown", freqMHz: [2480, 2500] }]),
  system("Old Radar", [{ band: "X-band", role: "unknown" }]),
  system("Silent"),
];
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useDrones: () => catalog,
  useAttached: () => true,
}));
vi.mock("@/shared/ui/intel-graph", () => ({
  useRelatedIntel: () => undefined,
  RelatedRail: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
afterEach(cleanup);

const options = () =>
  within(screen.getByLabelText("Inspect system"))
    .getAllByRole("option")
    .map((o) => o.textContent);

describe("the spectrum page", () => {
  it("says first how many of all systems have a frequency", () => {
    render(<SpectrumPage />);
    expect(screen.getByText("2 of 4")).toBeTruthy();
  });

  it("offers only systems with a frequency, and keeps the one a link names", () => {
    render(<SpectrumPage />);
    expect(options()).toEqual(["-- All systems --", "Mid-Band Jammer", "Relay"]);
    cleanup();
    render(<SpectrumPage focus="Silent" onFocusChange={() => {}} />);
    expect(options()).toContain("Silent");
    expect(screen.getByText("No radio links recorded.")).toBeTruthy();
  });

  it("says how many jammers an evasion gap is based on", () => {
    render(<SpectrumPage />);
    expect(screen.getByText("1 link without jammer cover, based on 1 jammer")).toBeTruthy();
  });

  it("holds systems without a frequency as a number that opens", () => {
    render(<SpectrumPage />);
    expect(screen.queryByText(/Old Radar: /)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /no frequency 1/ }));
    expect(screen.getByText("Old Radar: 1 band without a frequency")).toBeTruthy();
  });
});
