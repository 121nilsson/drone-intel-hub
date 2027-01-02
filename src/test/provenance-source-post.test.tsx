// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { ProvenanceSheet } from "@/features/dossier/provenance-sheet";
import { STORED_NAMES } from "./fixtures/stored-names";

const state = vi.hoisted(() => ({ loaded: [] as unknown[], lookup: vi.fn() }));
vi.mock("@/shared/infra/storage/store.functions", () => ({ fetchLinkPosts: state.lookup }));
vi.mock("@/shared/infra/use-services", () => ({
  useDispatches: () => state.loaded,
  useSources: () => [],
  useServices: () => ({ catalog: {} }),
  useSystemNames: () => STORED_NAMES,
}));
vi.mock("@/features/dossier/claim-review-panel", () => ({ ClaimReviewPanel: () => null }));
vi.mock("@/shared/ui/translate-button", () => ({ TranslateButton: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const PAGE = "https://example.org/w-1";
const claim: SpecClaim = {
  id: "c1",
  value: 1200,
  raw: "up to 1,200km",
  source: `Outlet · ${PAGE}`,
  sourceId: "outlet|1",
  date: "2026-12-21T00:00:00.000Z",
};
const spec: SpecAttribute = {
  key: "range",
  label: "Range",
  claims: [claim],
  discoveredBy: "ai",
};
const open = () =>
  render(
    <ProvenanceSheet
      selection={{ spec, claim }}
      droneId="w-1"
      droneName="W-1"
      specs={[spec]}
      onClose={() => {}}
    />,
  );
const stored = { id: "outlet|1", source: "Outlet", url: PAGE, text: "Ranges of up to 1,200km" };
const GONE = /no longer in the archive/;

beforeEach(() => {
  state.loaded = [];
  state.lookup.mockReset();
});
afterEach(cleanup);

describe("the post behind a claim", () => {
  it("is fetched from the archive when it is older than the posts the page holds", async () => {
    state.lookup.mockResolvedValue([{ ...stored, publishedAt: "Mon, 21 Dec 2026 08:00:00 +0000" }]);
    open();
    expect(screen.getByText("Looking up the source post…")).toBeInTheDocument();
    expect(screen.queryByText(GONE)).toBeNull();
    expect(await screen.findByText("Ranges of up to 1,200km")).toBeInTheDocument();
    expect(screen.getByText(/Source post · Outlet/)).toHaveTextContent("2026-12-21");
    expect(state.lookup).toHaveBeenCalledWith({ data: { ids: ["outlet|1"] } });
    expect(screen.getByRole("link", { name: /Open original/ })).toHaveAttribute("href", PAGE);
    expect(screen.queryByText(GONE)).toBeNull();
    // The feed holds the same posts as the page, so it is no way to this one.
    expect(screen.queryByText(/Search in feed|View post/)).toBeNull();
  });

  it("is said to be gone only when the archive does not hold it, and its page is still linked", async () => {
    state.lookup.mockResolvedValue([]);
    open();
    expect(await screen.findByText(GONE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open original/ })).toHaveAttribute("href", PAGE);
    expect(screen.getByRole("link", { name: /^Outlet/ })).toHaveAttribute("href", PAGE);
  });

  it("is not said to be gone when the lookup fails, and can be looked up again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.lookup.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([stored]);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(screen.queryByText(GONE)).toBeNull();
    expect(await screen.findByText("Ranges of up to 1,200km")).toBeInTheDocument();
  });

  it("is not looked up when the page holds it, and markup in it stays text", () => {
    const text = `<img src="x" onerror="alert(1)"> 1,200km`;
    state.loaded = [
      { ...stored, text, sourceName: "Outlet", externalId: "1", url: "javascript:alert(1)" },
    ];
    open();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText("View post →")).toBeInTheDocument();
    expect(state.lookup).not.toHaveBeenCalled();
    for (const a of document.querySelectorAll("a"))
      expect(a.getAttribute("href")).not.toMatch(/^javascript:/i);
  });
});
