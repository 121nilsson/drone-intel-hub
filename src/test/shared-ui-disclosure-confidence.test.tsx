// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfidenceMeter, ThresholdScale } from "@/shared/ui/confidence";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { FileDropZone } from "@/shared/ui/file-drop-zone";

afterEach(cleanup);

/**
 * The shared pieces the queue pages read from: a confidence is coloured by the live thresholds, not
 * by fixed cut-offs; a disclosure renders its content only while open; a drop zone keeps its name
 * while its status changes.
 */

describe("ConfidenceMeter", () => {
  const ink = (v: number) => {
    const { container } = render(
      <ConfidenceMeter value={v} discardBelow={0.25} mergeFrom={0.85} />,
    );
    const fill = container.querySelector("[style]")!;
    const cls = fill.className;
    cleanup();
    return cls;
  };

  it("is red below the discard threshold, green from the merge threshold, neutral between", () => {
    expect(ink(0.24)).toContain("bg-destructive");
    expect(ink(0.25)).toContain("bg-input");
    expect(ink(0.84)).toContain("bg-input");
    expect(ink(0.85)).toContain("bg-success");
  });

  it("stays neutral without thresholds and prints a whole percentage", () => {
    render(<ConfidenceMeter value={0.126} />);
    expect(screen.getByText("13%").className).not.toContain("destructive");
  });
});

describe("ThresholdScale", () => {
  it("puts a stop crowding the one before it on a second label line", () => {
    render(
      <ThresholdScale
        label="routing"
        stops={[
          { at: 0.25, label: "discard" },
          { at: 0.85, label: "merge" },
          { at: 0.9, label: "new" },
        ]}
        marker={{ at: 0.72, label: "last 72" }}
      />,
    );
    expect(screen.getByText("85 merge").className).toContain("top-8");
    expect(screen.getByText("90 new").className).toContain("top-12");
    expect(screen.getByText("25 discard").className).toContain("top-8");
    expect(screen.getByText("last 72")).toBeInTheDocument();
  });
});

describe("DisclosureRow", () => {
  it("renders its content only while open and reports the state", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <DisclosureRow title="Low confidence" count="367" open={false} onToggle={onToggle}>
        <p>rows</p>
      </DisclosureRow>,
    );
    const button = screen.getByRole("button", { name: /Low confidence/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("rows")).toBeNull();
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(
      <DisclosureRow title="Low confidence" count="367" open onToggle={onToggle}>
        <p>rows</p>
      </DisclosureRow>,
    );
    expect(screen.getByText("rows")).toBeInTheDocument();
  });
});

describe("FileDropZone", () => {
  it("is named by its label and described by its status", () => {
    render(
      <FileDropZone
        label="Dispatch text"
        value="abc"
        onChange={() => {}}
        status="Latin script, 3 characters"
      />,
    );
    const box = screen.getByRole("textbox", { name: "Dispatch text" });
    expect(box).toHaveAccessibleDescription("Latin script, 3 characters");
  });
});
