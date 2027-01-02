// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuditDisagreements } from "@/features/autonomy/audit-disagreements";
import { AuditPage } from "@/features/autonomy/audit-page";
import { CollectionPanel } from "@/features/sources/collection-panel";
import { RelevanceGatePanel } from "@/features/sources/relevance-gate-panel";

const server = vi.hoisted(() => ({
  fetchAuditDisagreements: vi.fn(),
  fetchAuditStatus: vi.fn(),
  drawAuditBatch: vi.fn(async () => ({})),
  fetchRelevanceGate: vi.fn(),
  removeRelevanceHint: vi.fn(),
  triggerAutoSync: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/shared/infra/use-services", () => ({
  useServices: () => ({}),
  useDrones: () => [],
  useSystemNames: () => ({}),
}));
vi.mock("@/shared/infra/verification/verification.functions", () => ({
  fetchAuditDisagreements: server.fetchAuditDisagreements,
  fetchAuditStatus: server.fetchAuditStatus,
  drawAuditBatch: server.drawAuditBatch,
  recordSecondLook: vi.fn(),
  answerAuditItem: vi.fn(),
  disputeAuditControl: vi.fn(),
  drawAuditFirstSession: vi.fn(),
  drawFormalAudit: vi.fn(),
  redrawVoidedAudit: vi.fn(),
}));
vi.mock("@/shared/infra/sources/relevance-gate.functions", () => ({
  fetchRelevanceGate: server.fetchRelevanceGate,
  removeRelevanceHint: server.removeRelevanceHint,
}));
vi.mock("@/shared/infra/sources/source-sync.functions", () => ({
  getSyncState: vi.fn(),
  triggerAutoSync: server.triggerAutoSync,
}));
vi.mock("@/shared/infra/ingest/auto-ingest", () => ({
  REANALYSIS_BATCH: 1,
  requeueFailed: vi.fn(),
  requeueStale: vi.fn(),
}));
vi.mock("@/features/autonomy/audit-formal", () => ({ FormalEvaluation: () => null }));

beforeEach(() => Object.values(server).forEach((fn) => fn.mockClear()));
afterEach(cleanup);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const down = new Error("server is down");

describe("a page that could not read or write", () => {
  it("does not say the reader contradicted no answer, and asks again when told to", async () => {
    let answer = (_: never[]) => {};
    server.fetchAuditDisagreements
      .mockRejectedValueOnce(down)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    render(<AuditDisagreements />);
    expect((await screen.findByRole("alert")).textContent).toContain("server is down");
    expect(screen.queryByText(/contradicted none/)).toBeNull();
    press("Try again");
    expect(screen.getByRole("button", { name: "Trying…" })).toBeDisabled();
    answer([]);
    expect(await screen.findByText(/contradicted none/)).toBeInTheDocument();
  });

  it("keeps the audit on screen when only the reading after an action failed", async () => {
    const status = {
      available: true,
      decision: "continue",
      budget: 0.05,
      overall: { answered: 0, errors: 0, cannotTell: 0, upperBound: 1 },
      byLanguage: [],
      byFamily: [],
      viaTranslation: 0,
      obviouslyWrong: 0,
      failedControls: [],
      voidedAnswers: 0,
      openCount: 0,
      seed: { size: 100, answered: 0, frozen: true },
      undrawn: 9,
    };
    server.fetchAuditStatus
      .mockResolvedValueOnce(status)
      .mockRejectedValueOnce(down)
      .mockResolvedValueOnce(status);
    render(<AuditPage />);
    await screen.findByText(/No claim has been answered yet/);
    press("Draw 50 more");
    expect((await screen.findByRole("alert")).textContent).toContain("server is down");
    expect(screen.getByText(/No claim has been answered yet/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled());
    press("Try again");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(server.fetchAuditStatus).toHaveBeenCalledTimes(3);
  });

  it("keeps the relevance report when a term could not be removed", async () => {
    server.fetchRelevanceGate.mockResolvedValue({
      enabled: true,
      hints: [{ term: "kamikaze", analysed: 0, withSystem: 0, withdraw: false }],
      missRate: {
        from: "2026-12-01",
        to: "2026-12-31",
        overall: { misses: 0, sampled: 0, unresolved: 0, upper: null, falseAlarms: 0 },
        controls: { saidNo: 0, shown: 0 },
        adjusted: null,
        bySource: [],
      },
    });
    server.removeRelevanceHint.mockRejectedValue(down);
    render(<RelevanceGatePanel />);
    await screen.findByText("kamikaze");
    press("Remove");
    expect((await screen.findByRole("alert")).textContent).toBe(
      '"kamikaze" could not be removed: server is down',
    );
    expect(screen.getByText("kamikaze")).toBeInTheDocument();
  });

  it("writes in the log why a sync or the queue stopped", async () => {
    server.triggerAutoSync.mockRejectedValue(down);
    const say = vi.fn();
    render(
      <CollectionPanel
        {...({
          busy: null,
          postgres: true,
          syncState: null,
          pending: 3,
          failed: 0,
          stale: 0,
        } as const)}
        {...{ work: null, remote: null, stopped: null, say }}
        setBusy={() => {}}
        setSyncState={() => {}}
        onSyncAll={async () => {}}
        onProcessQueue={() => Promise.reject(down)}
        onAddSource={() => {}}
      />,
    );
    press("Sync all now");
    await waitFor(() => expect(say).toHaveBeenCalledWith("Sync all now failed: server is down"));
    press(/Analyse queue/);
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith("The queue could not be analysed: server is down"),
    );
  });
});
