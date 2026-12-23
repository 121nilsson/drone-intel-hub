// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EnginePage } from "@/features/autonomy/engine-page";

/** Engine health answers from the detail pages' own readings; a reading that is missing says so. */

interface Reading {
  data: unknown;
  error: string | null;
}
const loading: Reading = { data: null, error: null };
let audit = loading;
let probes = loading;
let cost = loading;
const ok = (data: unknown): Reading => ({ data, error: null });

vi.mock("@/shared/infra/use-services", () => ({
  useAttached: () => true,
  useDrones: () => [],
  useSources: () => [],
}));
vi.mock("@/features/autonomy/use-autonomy-status", () => ({
  useAuditStatus: () => audit,
  useProbeReport: () => probes,
}));
vi.mock("@/features/autonomy/use-operations-status", () => ({
  useCostReport: () => cost,
  useSwitches: () => ok({ switches: [], settings: [] }),
  useOpsStatus: () => ok({ health: { ok: true, db: "none" } }),
  useNotifyStatus: () => ok({ webhookConfigured: true }),
  useWeekPerformance: () => loading,
}));
vi.mock("@/shared/ui/use-job-status", () => ({
  useJobStatus: () => ({ jobs: [], unavailable: false }),
  jobBroken: () => false,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#x">{children}</a>,
}));

afterEach(cleanup);

it("does not call the engine fine while a reading is still on its way", () => {
  render(<EnginePage />);
  expect(screen.getByText("Loading the measurements…")).toBeInTheDocument();
  expect(screen.getByText(/Reading jobs, switches/)).toBeInTheDocument();
  expect(screen.queryByText(/Nothing to look at/)).toBeNull();
});

it("says what could not be read instead of leaving it out", () => {
  cost = { data: null, error: "timeout" };
  audit = { data: null, error: "db down" };
  probes = ok({ summary: {} });
  render(<EnginePage />);
  expect(screen.getByText("Nothing to look at in what could be read")).toBeInTheDocument();
  expect(screen.getByText("Could not be read: daily ceilings.")).toBeInTheDocument();
  expect(screen.getByText("The audit could not be read (db down).")).toBeInTheDocument();
  expect(screen.queryByText("Nothing is measured yet.")).toBeNull();
});
