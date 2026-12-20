// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Charts, ImagePreview } from "@/features/design-system/data-controls";
import { Range } from "@/features/design-system/library-controls";

afterEach(cleanup);
afterEach(() => vi.unstubAllGlobals());

it("renders each chart sample with finite coordinates and current sample dates", () => {
  const { container } = render(<Charts />);
  const select = screen.getByLabelText<HTMLSelectElement>("Chart form");
  for (const { value } of Array.from(select.options)) {
    fireEvent.change(select, { target: { value } });
    const plot = container.querySelector("svg[role=img]");
    expect(plot, value).toBeTruthy();
    expect(plot?.outerHTML, value).not.toMatch(/NaN|Infinity|1970-/);
  }
});

it("opens a local lightbox without fetching a photo or offering removal", () => {
  const { container } = render(<ImagePreview />);
  expect(container.querySelector("img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Open/ }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.querySelector("img")).toBeNull();
  expect(dialog).not.toHaveTextContent(/remove/i);
});

it("exposes the sample slider value to assistive technology", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  render(<Range />);
  fireEvent.keyDown(screen.getByRole("slider", { name: "Sample progress" }), { key: "ArrowRight" });
  expect(screen.getByRole("progressbar", { name: "Sample completion" })).toHaveAttribute(
    "aria-valuenow",
    "61",
  );
});
