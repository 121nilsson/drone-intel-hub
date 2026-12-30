// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Procurement } from "@/entities/procurement/types";
import { ProcurementPage } from "@/features/procurement/procurement-page";
import { STORED_NAMES } from "./fixtures/stored-names";

const rec = (id: string, over: Partial<Procurement>): Procurement => ({
  id,
  company: "Acme",
  country: "SE",
  customer: "U.S. Navy",
  amount: "$2 billion",
  currency: "USD",
  notes: "Contract value: Acme signed a $2 billion contract for 40 radars",
  source: "Outlet",
  sourceUrl: `https://example.test/${id}`,
  announcedAt: "2026-12-01T09:30:00.000Z",
  createdAt: "2026-12-01T10:00:00.000Z",
  systemIds: ["r1"],
  systemNames: ["Radar One"],
  ...over,
});
const records = [
  rec("signed", {}),
  rec("nobody", { company: "Globex", customer: "", amount: "$5 billion" }),
  rec("budget", { notes: "Contract value: a $2 billion defence budget", company: "Unknown" }),
];
vi.mock("@/shared/infra/use-procurements", () => ({ useProcurements: () => records }));
vi.mock("@/shared/infra/use-services", () => ({
  useSystemNames: () => STORED_NAMES,
  useDrones: () => [],
  useAttached: () => true,
}));
vi.mock("@/shared/infra/storage/store.functions", () => ({
  fetchPostTimes: vi.fn(async () => null),
}));
vi.mock("@/shared/ui/remembered", () => ({ useRememberedSearch: () => undefined }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

afterEach(cleanup);

describe("the procurement page", () => {
  it("opens on contracts, with the incomplete ones apart and in no sum", () => {
    render(<ProcurementPage url={{}} setUrl={vi.fn()} />);
    const kinds = within(screen.getByRole("group", { name: "Kind of sum" }));
    expect(kinds.getByRole("button", { pressed: true }).textContent).toBe("Contracts (1)");
    expect(kinds.getByText("Incomplete (1)")).toBeTruthy();
    expect(screen.getByText("Sum of 1 signed in USD").nextSibling?.textContent).toMatch(/2/);
    expect(screen.queryByText("Globex")).toBeNull();
    expect(screen.getAllByText("40 units").length).toBeGreaterThan(0);
  });

  it("shows the report's date beside a date the report does not state, and its words when opened", () => {
    render(<ProcurementPage url={{}} setUrl={vi.fn()} />);
    expect(screen.getAllByText("Not stated").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/reported/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Acme signed a/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /What the reports say about Acme/ })[0]!);
    expect(screen.getAllByText(/Acme signed a/).length).toBeGreaterThan(0);
  });

  it("points to the other kinds when a system has none of this one", () => {
    const setUrl = vi.fn();
    render(<ProcurementPage url={{ type: "aid", system: "r1" }} setUrl={setUrl} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Budgets (1)" }).at(-1)!);
    expect(setUrl).toHaveBeenCalledWith({ type: "budget", system: "r1" });
  });
});
