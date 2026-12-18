// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { fetchLedgerCounts, fetchLedgerPage } from "@/shared/infra/autonomy/autonomy.functions";
import { fetchAutonomy } from "@/shared/infra/evaluation/evaluation.functions";
import { LedgerPage } from "@/features/autonomy/ledger-page";

vi.mock("@/shared/infra/autonomy/autonomy.functions", () => ({
  fetchLedgerPage: vi.fn(),
  fetchLedgerCounts: vi.fn(),
}));
vi.mock("@/shared/infra/evaluation/evaluation.functions", () => ({ fetchAutonomy: vi.fn() }));
const restoreCounterpart = vi.fn();
const restorePayload = vi.fn();
vi.mock("@/shared/infra/use-services", () => ({
  useServices: () => ({ catalog: { restoreCounterpart, restorePayload } }),
  useAttached: () => true,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const page = vi.mocked(fetchLedgerPage);
const counts = vi.mocked(fetchLedgerCounts);
const rules = vi.mocked(fetchAutonomy);

const event: AutonomyEvent = {
  id: "e1",
  at: "2026-12-01T10:00:00.000Z",
  action: "merge_auto_applied",
  actor: "merge-loop",
  actorKind: "system",
  targetCollection: "drones",
  targetId: "d1/x",
  reason: "two sources agree",
  reversible: true,
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const open = (props: { kind?: string; target?: string } = {}) => {
  rules.mockRejectedValue(new Error("no rules"));
  return render(<LedgerPage {...props} onChange={() => {}} />);
};

describe("LedgerPage", () => {
  it("lists what a catalogue repair took out and puts one back as the analyst's", async () => {
    const dropped = { name: "missile", quantity: 600, evidence: "600 Missiles" };
    counts.mockResolvedValue({ catalog_repaired: 1 });
    page.mockResolvedValue({
      events: [
        {
          ...event,
          action: "catalog_repaired",
          targetId: "catalogue",
          before: {
            counterparts: [{ droneId: "geran", name: "Geran", ids: ["geran-2"] }],
            payloads: [{ droneId: "s-400", name: "S-400", observations: [dropped] }],
          },
        },
      ],
      nextCursor: null,
    });
    restoreCounterpart.mockReturnValue({ name: "Geran" });
    restorePayload.mockReturnValue(undefined);
    open();
    expect(await screen.findByText("Taken out by this run (2)")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Put it back" });
    fireEvent.click(buttons[0]!);
    expect(restoreCounterpart).toHaveBeenCalledWith("geran", "geran-2");
    // The one that went back says so and cannot be sent twice; a refused one stays open.
    expect(screen.getByRole("button", { name: "Put back" })).toBeDisabled();
    fireEvent.click(buttons[1]!);
    expect(restorePayload).toHaveBeenCalledWith("s-400", dropped);
    expect(screen.getAllByRole("button", { name: "Put it back" })).toHaveLength(1);
  });

  it("lists rows with true totals per category", async () => {
    counts.mockResolvedValue({ merge_auto_applied: 3, gap_searched: 40 });
    page.mockResolvedValue({ events: [event], nextCursor: "c" });
    open();
    expect(await screen.findByText("two sources agree")).toBeInTheDocument();
    expect(screen.getByText("All 43")).toBeInTheDocument();
    expect(screen.getByText("Identity 3")).toBeInTheDocument();
    expect(screen.getByText("Sources and collection 40")).toBeInTheDocument();
    expect(screen.getByText("Load more")).toBeInTheDocument();
  });

  it("says the ledger is empty, and says differently when a filter matches nothing", async () => {
    counts.mockResolvedValue({});
    page.mockResolvedValue({ events: [], nextCursor: null });
    const { unmount } = open();
    expect(await screen.findByText(/No decisions recorded yet/)).toBeInTheDocument();
    unmount();
    open({ target: "d9" });
    expect(await screen.findByText("No events match this filter.")).toBeInTheDocument();
    expect(screen.getByText("d9")).toBeInTheDocument();
  });

  it("shows a storage failure with its error text", async () => {
    counts.mockResolvedValue({});
    page.mockRejectedValue(new Error("connection refused"));
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("connection refused");
    expect(screen.queryByText(/No decisions recorded yet/)).not.toBeInTheDocument();
  });
});
