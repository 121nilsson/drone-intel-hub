// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IncidentReaderPanel } from "@/features/autonomy/incident-reader-panel";
import { incidentReaderStanding } from "@/entities/incident/reader-controls";
import { CONTROL_POSTS } from "@/entities/incident/reader-control-posts";
import type { IncidentReaderStatus } from "@/shared/contracts/incidents";
import type { ButtonState } from "@/shared/contracts/switches-report";

let on = false;
let button: ButtonState = {};
let status: IncidentReaderStatus;
const setSwitch = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/autonomy/switches.functions", () => ({
  fetchSwitches: async () => ({
    switches: [{ name: "incident_reading", env: "INCIDENT_READING", on, button, jobs: [] }],
    settings: [],
  }),
  setSwitch,
}));
vi.mock("@/shared/infra/incidents/reader.functions", () => ({
  fetchIncidentReader: async () => status,
}));

const standing = (wrong: number) =>
  incidentReaderStanding(
    CONTROL_POSTS.map((c, i) => ({ controlId: c.id, right: i >= wrong, askedAt: "" })),
  );

beforeEach(() => {
  on = false;
  button = { offBecause: "not_switched_on" };
  status = {
    reader: { provider: "relay", model: "small-1", promptVersion: "v" },
    standing: standing(0),
    bar: { foundShare: 0.8, maxInvented: 1 },
    today: { used: { input: 1234, output: 56 }, ceiling: { input: 600_000, output: 150_000 } },
    backfill: { used: { input: 0, output: 0 }, ceiling: { input: 2_000_000, output: 500_000 } },
    waiting: 12,
    backfillLeft: 1387,
    backfillDays: 30,
    queued: 39,
    queueLimit: 30,
    agreement: { placed: 0, placedFound: 0, setAside: 0 },
  };
  setSwitch.mockReset();
});
afterEach(cleanup);

describe("Incident reading on the Operations page", () => {
  it("shows the state, the bar, the use and what is left, and switches it on", async () => {
    setSwitch.mockImplementation(async ({ data }) => {
      on = data.on;
      button = {};
      return { on };
    });
    render(<IncidentReaderPanel />);
    const control = await screen.findByRole("switch", { name: "Read incidents" });
    expect(control).not.toBeChecked();
    expect(screen.getByText("It has not been switched on.")).toBeInTheDocument();
    expect(await screen.findByText(/12 of 12 incidents found \(needs 80 %\)/)).toBeInTheDocument();
    expect(screen.getByText(/1,234 of 600,000 tokens in/)).toBeInTheDocument();
    expect(screen.getByText(/1,387 left/)).toHaveTextContent("more than 30 posts");
    fireEvent.click(control);
    expect(await screen.findByText("It reads every 15 minutes.")).toBeInTheDocument();
    expect(setSwitch).toHaveBeenCalledWith({ data: { name: "incident_reading", on: true } });
    expect(control).toBeChecked();
  });

  it("says when the environment forbids it, and offers no press", async () => {
    button = { offBecause: "environment" };
    render(<IncidentReaderPanel />);
    expect(await screen.findByRole("switch")).toBeDisabled();
    expect(screen.getByText(/INCIDENT_READING=off in the environment/)).toBeInTheDocument();
  });

  it("says when the setting cannot be read", async () => {
    button = { offBecause: "unreadable" };
    render(<IncidentReaderPanel />);
    expect(await screen.findByRole("switch")).toBeDisabled();
    expect(screen.getByText(/setting could not be read from the database/)).toBeInTheDocument();
  });

  it("says why a reader that is on does not read, and what it got wrong", async () => {
    on = true;
    button = {};
    status = { ...status, standing: standing(3), stopped: "its controls are below the bar" };
    render(<IncidentReaderPanel />);
    expect(await screen.findByText(/Not reading: its controls are below/)).toBeInTheDocument();
    expect(screen.getByText(/Wrong on en-strike/)).toBeInTheDocument();
  });

  it("shows a press that failed", async () => {
    setSwitch.mockRejectedValue(new Error("no database configured"));
    render(<IncidentReaderPanel />);
    fireEvent.click(await screen.findByRole("switch"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not changed: no database configured",
    );
  });
});
