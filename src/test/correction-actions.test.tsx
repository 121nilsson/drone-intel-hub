import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutoCorrection } from "@/entities/drone/types";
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

afterEach(cleanup);

describe("correction review actions", () => {
  it("accepts an exact proposal in one click with no source-check assertion by default", async () => {
    const onDecide = vi.fn(async () => {});
    render(<CorrectionActions proposal={proposal} onDecide={onDecide} />);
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
      <CorrectionActions proposal={{ ...proposal, kind: "implausible" }} onDecide={onDecide} />,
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
    render(<CorrectionActions proposal={proposal} onDecide={onDecide} />);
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
});
