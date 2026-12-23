// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { SwitchesReport } from "@/shared/contracts/switches-report";
import type { AttemptSummary } from "@/shared/contracts/ai-attempts";
import { SwitchesPanel } from "@/features/autonomy/switches-panel";
import { AttemptPanel } from "@/features/autonomy/performance/attempt-panel";

/**
 * The panels keep what differs in view and fold the rest: the switches that are off, with since
 * when, and the busiest provider pairs.
 */

let switches: SwitchesReport;
vi.mock("@/shared/infra/autonomy/switches.functions", () => ({
  fetchSwitches: async () => switches,
}));

const attempt = (purpose: string, sent: number): AttemptSummary => ({
  provider: "relay",
  account: "relay",
  model: "m",
  tier: "tier1",
  purpose,
  kind: "first",
  band: "small",
  callerFunded: false,
  sent,
  successes: sent,
  timeouts: 0,
  mismatches: 0,
  unknown: 0,
  input: 10,
  output: 5,
  weightedInput: 10,
  weightedOutput: 5,
  mean: 100,
  p50: 100,
  p95: 100,
});
const attempts = Array.from({ length: 15 }, (_, i) => attempt(`purpose_${i}`, i + 1));
// One `attemptReport` for every render, as the provider gives: the panel reloads, and mounts a new
// table, whenever it is a new function.
const services = {
  attemptReport: async () => ({ available: true, accounts: [], rows: attempts }),
};
vi.mock("@/shared/infra/use-services", () => ({ useServices: () => services }));

afterEach(cleanup);

const sw = (name: string, on: boolean, setExplicitly = false, button?: object) => ({
  ...(button ? { button } : {}),
  name,
  env: name.toUpperCase(),
  on,
  setExplicitly,
  jobs: [],
  description: `What ${name} lets run.`,
});

describe("Switches", () => {
  it("lists only the switches that are off, with since when, and folds the rest", async () => {
    switches = {
      switches: [
        sw("autocorrect", true),
        sw("brief_refresh", false, true),
        sw("probe", true, true),
        sw("incident_reading", false, false, {
          stored: false,
          changedAt: "2026-12-22T20:03:00.000Z",
          offBecause: "not_switched_on",
        }),
      ],
      settings: [],
    } as unknown as SwitchesReport;
    render(<SwitchesPanel />);
    const table = within(await screen.findByRole("table", { name: "Switches that are off" }));
    expect(table.getByText("brief_refresh")).toBeInTheDocument();
    expect(table.getByText("by the environment, which records no time")).toBeInTheDocument();
    expect(table.getByText(/^since .*22.* UTC$/)).toBeInTheDocument();
    expect(table.queryByText("probe")).toBeNull();
    expect(table.queryByText("autocorrect")).toBeNull();
    expect(screen.getByText("2 on ·", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Switches that are on/ }));
    expect(
      within(screen.getByRole("table", { name: "Switches that are on" })).getByText("autocorrect"),
    ).toBeInTheDocument();
  });
});

describe("Model performance", () => {
  it("shows the busiest twelve rows first and the rest on request", async () => {
    render(<AttemptPanel />);
    const table = await screen.findByRole("table", { name: "Provider attempts" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(12);
    expect(within(rows[0]!).getByText("purpose_14")).toBeInTheDocument();
    expect(screen.getByText("The 12 busiest of 15 rows")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(within(table).getAllByRole("row")).toHaveLength(16);
  });
});
