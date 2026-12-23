// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Procurement } from "@/entities/procurement/types";
import type { MonitoredSource } from "@/entities/source/types";
import { ProcurementPage } from "@/features/procurement/procurement-page";
import { SourceRow } from "@/features/sources/source-row";

const state = vi.hoisted(() => ({ procurements: [] as unknown[] }));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/shared/infra/use-procurements", () => ({
  useProcurements: () => state.procurements,
}));
vi.mock("@/shared/infra/use-services", async (original) => ({
  ...(await original<object>()),
  useDrones: () => [],
  useDispatches: () => [],
  useAttached: () => true,
  useServices: () => ({
    attached: Promise.resolve(),
    sources: { update: vi.fn(), remove: vi.fn(), add: vi.fn() },
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a monitored source on a phone", () => {
  const source: MonitoredSource = {
    id: "s1",
    name: "Example bulletin",
    platform: "RSS",
    handle: "https://example.org/feed",
    domain: "Air",
  } as MonitoredSource;

  it("keeps settings and rare actions behind Edit, and says what they are set to", () => {
    render(<SourceRow s={source} y={undefined} busy={null} onSync={vi.fn()} />);
    const remove = screen.getByRole("button", { name: "Remove" });
    const settings = screen.getAllByRole("combobox")[0]!;
    // Hidden below sm only: from there up they show whether or not Edit was pressed.
    expect(remove).toHaveClass("hidden", "sm:inline-flex");
    expect(settings.closest(".hidden")).toHaveClass("sm:flex");
    expect(screen.getByText(/kind unclassified/, { selector: "p" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit Example bulletin" }));
    expect(remove).not.toHaveClass("hidden");
    expect(settings.closest(".hidden")).toBeNull();
    const done = screen.getByRole("button", { name: "Done editing Example bulletin" });
    expect(done).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(done);
    expect(remove).toHaveClass("hidden");
  });
});

describe("a contract where the table has no room", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(340);
  });

  it("shows everything the table shows, and the whole note once opened", () => {
    const notes = `The ministry signed a contract. ${"Three systems with spare parts and training. ".repeat(12)}The end.`;
    const contract: Procurement = {
      id: "c1",
      company: "Example Works",
      country: "SE",
      customer: "Sample ministry (procurement agency)",
      program: "Programme nine",
      amount: "12 million",
      currency: "EUR",
      notes,
      systemNames: ["Sample system"],
      source: "Daily bulletin",
      sourceUrl: "https://example.org/a",
      createdAt: "2026-12-01T00:00:00.000Z",
    } as unknown as Procurement;
    state.procurements = [contract];
    render(<ProcurementPage url={{}} setUrl={vi.fn()} />);
    expect(screen.queryByRole("table")).toBeNull();
    const row = within(screen.getByTestId("contract-event"));
    expect(row.getByText("Example Works")).toBeInTheDocument();
    expect(row.getByText(/12 million/)).toBeInTheDocument();
    expect(row.getByText(/Sample ministry/)).toBeInTheDocument();
    expect(row.getByText("Programme nine")).toBeInTheDocument();
    expect(screen.queryByText(/The end\.$/)).toBeNull();
    fireEvent.click(row.getByRole("button", { name: /What the reports say about Example Works/ }));
    expect(screen.getByText(/The end\.$/)).not.toHaveClass("line-clamp-3");
  });
});
