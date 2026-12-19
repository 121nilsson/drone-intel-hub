// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DomainCoverage } from "@/features/briefing/domain-coverage";

afterEach(cleanup);

describe("Briefing domain coverage", () => {
  const air = { domain: "Air" } as const;
  const sea = { domain: "Sea" } as const;
  it("switches the chart between systems in reports and the full catalog, keeping both columns visible", () => {
    render(<DomainCoverage systems={[air, sea, { domain: "Air" }]} reported={[{ drone: air }]} />);
    const figure = screen.getByRole("figure");
    expect(figure.textContent).toBe("1Reported");
    expect(figure.querySelectorAll("circle[pathLength]")).toHaveLength(1);
    const row = screen.getByRole("row", { name: "Air 1 2" });
    fireEvent.click(screen.getByRole("button", { name: "Catalog" }));
    expect(figure.textContent).toBe("3In catalog");
    expect(figure.querySelectorAll("circle[pathLength]")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Catalog" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(
      within(row)
        .getAllByRole("cell")
        .map((el) => el.textContent),
    ).toEqual(["Air", "1", "2"]);
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(figure.textContent).toBe("1Reported");
  });
  it("keeps a quiet week separate from an empty catalog", () => {
    const { rerender } = render(<DomainCoverage systems={[sea]} reported={[]} />);
    const figure = screen.getByRole("figure");
    expect(figure.textContent).toBe("0Reported");
    expect(figure.querySelector("circle[pathLength]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Catalog" }));
    expect(figure.textContent).toBe("1In catalog");
    rerender(<DomainCoverage systems={[]} reported={[]} />);
    expect(figure.textContent).toBe("0In catalog");
    expect(figure.querySelector("circle[pathLength]")).toBeNull();
  });
});
