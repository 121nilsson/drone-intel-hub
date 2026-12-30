// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import {
  fetchLedgerCounts,
  fetchLedgerFacets,
  fetchLedgerPage,
  undoMergedReport,
} from "@/shared/infra/autonomy/autonomy.functions";
import { fetchAutonomy } from "@/shared/infra/evaluation/evaluation.functions";
import { undoVerifierPathHold } from "@/shared/infra/verification/verifier-paths.functions";
import { LedgerPage, type LedgerFilter } from "@/features/autonomy/ledger-page";
import { STORED_NAMES } from "./fixtures/stored-names";

vi.mock("@/shared/infra/autonomy/autonomy.functions", () => ({
  fetchLedgerPage: vi.fn(),
  fetchLedgerCounts: vi.fn(),
  fetchLedgerFacets: vi.fn(),
  undoMergedReport: vi.fn(),
}));
vi.mock("@/shared/infra/evaluation/evaluation.functions", () => ({ fetchAutonomy: vi.fn() }));
vi.mock("@/shared/infra/verification/verifier-paths.functions", () => ({
  undoVerifierPathHold: vi.fn(),
  fetchVerifierPaths: vi.fn(),
}));
const restoreCounterpart = vi.fn();
const restorePayload = vi.fn();
const restoreStartingLabels = vi.fn();
const restoreEventDate = vi.fn();
const restoreOperator = vi.fn();
const reviewClaim = vi.fn();
const getDrone = vi.fn();
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useServices: () => ({
    catalog: {
      restoreCounterpart,
      restorePayload,
      restoreStartingLabels,
      restoreEventDate,
      restoreOperator,
      reviewClaim,
    },
    drones: { get: getDrone },
  }),
  useAttached: () => true,
  useDrones: () => [{ id: "geran-2-1a2b", name: "Geran-2" }],
  useSources: () => [{ id: "militarnyi-rss", name: "Militarnyi (UA RSS)" }],
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const page = vi.mocked(fetchLedgerPage);
const counts = vi.mocked(fetchLedgerCounts);
const facets = vi.mocked(fetchLedgerFacets);
const rules = vi.mocked(fetchAutonomy);
const undoHold = vi.mocked(undoVerifierPathHold);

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

const open = (props: LedgerFilter = {}, onChange: (next: LedgerFilter) => void = () => {}) => {
  rules.mockRejectedValue(new Error("no rules"));
  if (!facets.getMockImplementation()) facets.mockResolvedValue(null);
  return render(<LedgerPage {...props} onChange={onChange} />);
};

describe("LedgerPage", () => {
  it("lists what a catalogue repair took out and puts one back as the analyst's", async () => {
    const dropped = { name: "missile", quantity: 600, evidence: "600 Missiles" };
    const labels = {
      claims: [{ specKey: "range", claimId: "c1", source: "ISW", date: "2026-10-06" }],
      notes: [],
    };
    const report = { source: "Feed", evidence: "struck Merefa", date: "2026-12-05" };
    const dated = {
      id: "e1",
      date: "2026-12-04",
      was: [{ id: "e1", kind: "strike", dateLabel: "Friday evening, Dec. 4", sources: [report] }],
    };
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
            startingLabels: [{ droneId: "geran-2", name: "Geran-2", labels }],
            eventDates: [{ droneId: "geran", name: "Geran", events: [dated] }],
            operators: [{ droneId: "hacm", name: "HACM", codes: ["RU"] }],
          },
        },
      ],
      nextCursor: null,
    });
    restoreCounterpart.mockReturnValue({ name: "Geran" });
    restorePayload.mockReturnValue(undefined);
    restoreStartingLabels.mockReturnValue({ name: "Geran-2" });
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Taken out or redated by this run 5" }),
    );
    const buttons = screen.getAllByRole("button", { name: "Put it back" });
    fireEvent.click(buttons[0]!);
    expect(restoreCounterpart).toHaveBeenCalledWith("geran", "geran-2");
    // The one that went back says so and cannot be sent twice; a refused one stays open.
    expect(screen.getByRole("button", { name: "Put back" })).toBeDisabled();
    fireEvent.click(buttons[1]!);
    expect(restorePayload).toHaveBeenCalledWith("s-400", dropped);
    expect(screen.getAllByRole("button", { name: "Put it back" })).toHaveLength(4);
    // The operator's row comes after the payload's.
    restoreOperator.mockReturnValue({ name: "HACM" });
    expect(screen.getByText("HACM: used by Russia")).toBeInTheDocument();
    fireEvent.click(buttons[2]!);
    expect(restoreOperator).toHaveBeenCalledWith("hacm", "RU");
    fireEvent.click(buttons[3]!);
    expect(restoreStartingLabels).toHaveBeenCalledWith("geran-2", labels);
    expect(screen.getByText(/Geran-2: outlet and date .*ISW/)).toBeInTheDocument();
    restoreEventDate.mockReturnValue({ name: "Geran" });
    fireEvent.click(buttons[4]!);
    expect(restoreEventDate).toHaveBeenCalledWith("geran", dated);
    expect(screen.getByText(/“Friday evening, Dec. 4”: no date → 2026-12-04/)).toBeInTheDocument();
  });

  it("rejects a figure a catalogue repair put back, as the analyst's verdict", async () => {
    const claim = { id: "c9", value: 40, source: "Feed", date: "2026-10-06" };
    const spec = { key: "range", label: "Range", discoveredBy: "ai", claims: [claim] };
    counts.mockResolvedValue({ catalog_repaired: 1 });
    page.mockResolvedValue({
      events: [
        {
          ...event,
          action: "catalog_repaired",
          targetId: "catalogue",
          before: {},
          after: {
            restored: [
              { droneId: "z", name: "Zorka-9", specKey: "range", claimId: "c9", value: "40" },
              { droneId: "z", name: "no claim id" },
            ],
          },
        },
      ],
      nextCursor: null,
    });
    getDrone.mockReturnValue({ id: "z", name: "Zorka-9", specs: [spec] });
    reviewClaim.mockResolvedValue({});
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Put back by this run 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Rejected" })).toBeDisabled());
    expect(reviewClaim).toHaveBeenCalledWith(
      "z",
      "range",
      claim,
      { verdict: "rejected", issue: "value" },
      expect.any(String),
    );
  });

  it("takes a merged report back in two steps, only where the row says it can", async () => {
    const merged: AutonomyEvent = {
      ...event,
      action: "candidate_auto_merged",
      targetId: "geran-5/c1-x",
    };
    counts.mockResolvedValue({ candidate_auto_merged: 3 });
    page.mockResolvedValue({
      events: [
        merged,
        { ...merged, id: "e2", targetId: "geran-5", reversible: false },
        { ...merged, id: "e3", targetId: "geran-5/c2-x", reversedBy: "e4" },
      ],
      nextCursor: null,
    });
    vi.mocked(undoMergedReport).mockResolvedValue({ withdrawn: false, reason: "it changed" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Take back" }));
    expect(undoMergedReport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not taken back: it changed.");
    expect(undoMergedReport).toHaveBeenCalledWith({ data: { targetId: "geran-5/c1-x" } });
  });

  it("lists rows with true totals per category", async () => {
    counts.mockResolvedValue({ merge_auto_applied: 3, gap_searched: 40 });
    page.mockResolvedValue({ events: [event], nextCursor: "c" });
    open();
    expect(await screen.findByText("Two sources agree")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All 43" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Identity 3" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sources and collection 40" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load older decisions" })).toBeInTheDocument();
  });

  it("says the ledger is empty, and says differently when a filter matches nothing", async () => {
    counts.mockResolvedValue({});
    page.mockResolvedValue({ events: [], nextCursor: null });
    const { unmount } = open();
    expect(await screen.findByText(/No decisions recorded yet/)).toBeInTheDocument();
    unmount();
    open({ target: "d9" });
    expect(await screen.findByText("No decisions match this filter")).toBeInTheDocument();
    expect(screen.getByText("d9")).toBeInTheDocument();
  });

  it("shows a storage failure with its error text", async () => {
    counts.mockResolvedValue({});
    page.mockRejectedValue(new Error("connection refused"));
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("connection refused");
    expect(screen.queryByText(/No decisions recorded yet/)).not.toBeInTheDocument();
  });

  it("leaves out runs that changed nothing, and says how many there were each day", async () => {
    const day = new Date(event.at);
    const two = (n: number) => String(n).padStart(2, "0");
    const key = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
    counts.mockResolvedValue({ merge_auto_applied: 1 });
    page.mockResolvedValue({ events: [event], nextCursor: null });
    facets.mockResolvedValue({ loops: { pipeline: 1 }, quietDays: { [key]: 87 } });
    const changed = vi.fn();
    open({}, changed);
    expect(await screen.findByText("87 runs without a decision of their own")).toBeInTheDocument();
    expect(page.mock.calls[0]![0]).toMatchObject({ data: { changesOnly: true } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Show runs without a decision/ }));
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ runs: true }));
  });

  it("shows a run when the address asks for its kind", async () => {
    counts.mockResolvedValue({ verification_run: 1 });
    page.mockResolvedValue({ events: [], nextCursor: null });
    open({ kind: "verification_run" });
    await waitFor(() => expect(page).toHaveBeenCalled());
    expect(page.mock.calls[0]![0]!.data).not.toHaveProperty("changesOnly");
  });

  it("asks the server for the state, loop and system, for the rows and the totals alike", async () => {
    counts.mockResolvedValue({ merge_auto_applied: 1 });
    page.mockResolvedValue({ events: [event], nextCursor: null });
    facets.mockResolvedValue({ loops: { pipeline: 7 }, quietDays: {} });
    const changed = vi.fn();
    open({ state: "taken_back", loop: "pipeline", target: "geran-2-1a2b" }, changed);
    await screen.findByText("Two sources agree");
    const asked = { state: "taken_back", loop: "pipeline", target: "geran-2-1a2b" };
    expect(page.mock.calls[0]![0]).toMatchObject({ data: asked });
    expect(counts.mock.calls[0]![0]).toMatchObject({ data: asked });
    expect(screen.getByRole("combobox", { name: "System" })).toHaveValue("Geran-2");
    fireEvent.change(screen.getByRole("combobox", { name: "Show" }), {
      target: { value: "undoable" },
    });
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ ...asked, state: "undoable" }));
  });

  it("lists nothing for a kind of decision with no row under the other filters", async () => {
    counts.mockResolvedValueOnce({ merge_auto_applied: 1 }).mockResolvedValue({});
    page.mockResolvedValue({ events: [event], nextCursor: null });
    const { rerender } = open();
    await screen.findByText("Two sources agree");
    fireEvent.click(await screen.findByRole("button", { name: /^Identity/ }));
    rerender(<LedgerPage state="taken_back" onChange={() => {}} />);
    expect(await screen.findByText("No decisions match this filter")).toBeInTheDocument();
    expect(screen.queryByText("Two sources agree")).toBeNull();
  });

  it("shows before and after, and a source by its name", async () => {
    counts.mockResolvedValue({ entailment_vote_applied: 1, image_text_added: 1 });
    page.mockResolvedValue({
      events: [
        {
          ...event,
          action: "entailment_vote_applied",
          before: { grade: "unconfirmed", source: "Kyiv Post · https://www.kyivpost.com/post/1" },
          after: { grade: "confirmed" },
        },
        {
          ...event,
          id: "e2",
          action: "image_text_added",
          targetCollection: "dispatches",
          targetId: "militarnyi-rss|rss:https://militarnyi.com/uk/news/x",
        },
      ],
      nextCursor: null,
    });
    open();
    expect(await screen.findByText("unconfirmed")).toBeInTheDocument();
    expect(screen.getByText("confirmed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Kyiv Post/ })).toHaveAttribute(
      "href",
      "https://www.kyivpost.com/post/1",
    );
    expect(screen.getByText(/from Militarnyi \(UA RSS\)/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("https://");
  });

  describe("a held verifier path", () => {
    const held: AutonomyEvent = {
      ...event,
      id: "h1",
      action: "verifier_path_held",
      actor: "verifier-paths",
      targetCollection: "verifier_path",
      targetId: "identity.post",
      verdict: "held",
      reason:
        "Verifier path identity.post (The only system the post names) held: 120 claim(s) turn uncertain until a later verifier version is within budget.",
    };

    it("offers Release on a hold nobody has undone, and releases it after a confirmation", async () => {
      counts.mockResolvedValue({ verifier_path_held: 1 });
      page.mockResolvedValue({ events: [held], nextCursor: null });
      undoHold.mockResolvedValue({ released: true, reason: "released" });
      open();
      expect(await screen.findByText(/120 claim\(s\) turn uncertain/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Release" }));
      expect(undoHold).not.toHaveBeenCalled();
      page.mockResolvedValue({ events: [{ ...held, reversedBy: "r1" }], nextCursor: null });
      fireEvent.click(screen.getByRole("button", { name: "Confirm release" }));
      await waitFor(() =>
        expect(undoHold).toHaveBeenCalledWith({ data: { rule: "identity.post" } }),
      );
      // The list is read again, so the row shows what is stored: taken back, with no action.
      expect(await screen.findByText("Taken back", { selector: "span" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Release" })).not.toBeInTheDocument();
    });

    it("shows why a release failed and leaves the action in place", async () => {
      counts.mockResolvedValue({ verifier_path_held: 1 });
      page.mockResolvedValue({ events: [held], nextCursor: null });
      undoHold.mockRejectedValue(new Error("database is down"));
      open();
      fireEvent.click(await screen.findByRole("button", { name: "Release" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm release" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Not released: database is down");
    });

    it("offers nothing on a hold that was released, nor on other kinds of row", async () => {
      counts.mockResolvedValue({ verifier_path_held: 1, merge_auto_applied: 1 });
      page.mockResolvedValue({ events: [{ ...held, reversedBy: "r1" }, event], nextCursor: null });
      open();
      expect(await screen.findByText("Taken back", { selector: "span" })).toBeInTheDocument();
      expect(screen.getByText("Two sources agree")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Release" })).not.toBeInTheDocument();
    });
  });
});
