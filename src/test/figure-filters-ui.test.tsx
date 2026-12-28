// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FigureFilters } from "@/features/catalog/figure-filters";

const show = (value: string[] = []) => {
  const onBound = vi.fn();
  render(
    <FigureFilters
      value={value}
      confirmedOnly={false}
      known={{ range: 3 }}
      onBound={onBound}
      onConfirmedOnly={() => {}}
    />,
  );
  return { onBound, min: screen.getByLabelText<HTMLInputElement>("Range, at least, km") };
};

describe("typing a figure bound", () => {
  it("applies on Enter, once, and keeps the field in focus", () => {
    const { onBound, min } = show();
    min.focus();
    fireEvent.change(min, { target: { value: "500" } });
    expect(onBound).not.toHaveBeenCalled();
    fireEvent.keyDown(min, { key: "Enter" });
    expect(document.activeElement).toBe(min);
    fireEvent.blur(min);
    expect(onBound).toHaveBeenCalledTimes(1);
    expect(onBound.mock.calls[0]!.slice(1)).toEqual(["min", 500]);
  });

  it("keeps text that is no number, marked, and applies nothing", () => {
    const { onBound, min } = show(["range:500.."]);
    fireEvent.change(min, { target: { value: "far" } });
    fireEvent.blur(min);
    expect(onBound).not.toHaveBeenCalled();
    expect(min.value).toBe("far");
    expect(min.getAttribute("aria-invalid")).toBe("true");
  });

  it("says when the bounds are crossed", () => {
    show(["range:600..500"]);
    expect(screen.getByRole("status").textContent).toContain("above the maximum");
  });
});
