// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutoCorrection, SpecClaim } from "@/entities/drone/types";
import { CorrectionActions } from "@/shared/ui/correction-actions";

const proposal: AutoCorrection = {
  kind: "unit",
  basis: "bounds",
  value: 20,
  unit: "km",
  factor: 0.001,
  at: "2026-12-01T10:00:00Z",
  applied: false,
};
const selection = {
  droneId: "system",
  placement: "range.max",
  claim: {
    id: "original",
    value: 20000,
    source: "Report",
    date: proposal.at,
    evidence: "First excerpt",
    autoCorrection: proposal,
  } satisfies SpecClaim,
};

afterEach(cleanup);

describe("correction review actions", () => {
  it("accepts an exact proposal in one click with no source-check assertion by default", async () => {
    const onDecide = vi.fn(async () => {});
    render(<CorrectionActions {...selection} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept correction" }));
    await waitFor(() =>
      expect(onDecide).toHaveBeenCalledWith({
        outcome: "accept_proposal",
        sourceChecked: false,
      }),
    );
  });

  it("rejects a flag in one click and never offers to accept an implausibility-only replacement", async () => {
    const onDecide = vi.fn(async () => {});
    render(
      <CorrectionActions
        {...selection}
        claim={{ ...selection.claim, autoCorrection: { ...proposal, kind: "implausible" } }}
        onDecide={onDecide}
      />,
    );
    expect(screen.queryByRole("button", { name: "Accept correction" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reject figure" }));
    await waitFor(() =>
      expect(onDecide).toHaveBeenCalledWith({
        outcome: "reject_without_replacement",
      }),
    );
  });

  it("requires a fresh source-check assertion when switching to a typed replacement", async () => {
    const onDecide = vi.fn(async () => {});
    render(<CorrectionActions {...selection} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Enter replacement" }));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByLabelText("Replacement figure"), { target: { value: "30 km" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save replacement" }));
    await waitFor(() =>
      expect(onDecide).toHaveBeenCalledWith({
        outcome: "enter_replacement",
        value: "30 km",
        sourceChecked: true,
      }),
    );
  });

  it.each([
    [
      "the original evidence",
      { ...selection, claim: { ...selection.claim, evidence: "Updated excerpt" } },
    ],
    ["the placement", { ...selection, placement: "range.operational" }],
  ])("clears the draft and source assertion when %s changes with the same proposal", (_, next) => {
    const onDecide = vi.fn(async () => {});
    const { rerender } = render(<CorrectionActions {...selection} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Enter replacement" }));
    fireEvent.change(screen.getByLabelText("Replacement figure"), { target: { value: "30 km" } });
    fireEvent.click(screen.getByRole("checkbox"));

    rerender(<CorrectionActions {...next} onDecide={onDecide} />);
    expect(screen.queryByLabelText("Replacement figure")).toBeNull();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Enter replacement" }));
    expect((screen.getByLabelText("Replacement figure") as HTMLInputElement).value).toBe("");
  });
});
