// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outletKey } from "@/entities/source/outlet-record";
import type { MonitoredSource } from "@/entities/source/types";
import { SourcesPage } from "@/features/sources/sources-page";

const mocks = vi.hoisted(() => ({
  sources: [] as unknown[],
  counts: vi.fn(),
  echo: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  add: vi.fn(),
  toast: vi.fn(),
  nav: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => mocks.nav,
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  useServerFn: (fn: unknown) => fn,
}));
const NONE = vi.hoisted((): unknown[] => []);
vi.mock("@/shared/infra/use-services", async (original) => ({
  ...(await original<object>()),
  useDrones: () => NONE,
  useDispatches: () => NONE,
  useSources: () => mocks.sources,
  useAttached: () => true,
  useServices: () => ({
    sources: { update: mocks.update, remove: mocks.remove, add: mocks.add },
  }),
}));
vi.mock("@/shared/infra/storage/store.functions", async (original) => ({
  ...(await original<object>()),
  fetchPostsBySource: mocks.counts,
  getStoreStatus: async () => ({ postgres: true }),
}));
vi.mock("@/shared/infra/sources/echo-network.functions", () => ({ fetchEchoNetworks: mocks.echo }));
vi.mock("@/shared/infra/sources/source-sync.functions", () => ({
  getSyncState: async () => ({
    configured: true,
    lastSync: null,
    progress: null,
    cooldownUntil: null,
  }),
  triggerAutoSync: vi.fn(),
}));

const base = { platform: "RSS", domain: "Air", notes: "", lastFetched: "2026-12-22T00:00:00Z" };
const alpha = {
  ...base,
  id: "s1",
  name: "Alpha Wire",
  handle: "https://alpha.example.net/feed",
  kind: "media",
  alignment: "UA",
} as MonitoredSource;
const beta = {
  ...base,
  id: "s2",
  name: "Beta Post",
  handle: "@beta",
  lastError: "HTTP 500",
} as MonitoredSource;

beforeEach(() => {
  mocks.sources = [alpha, beta];
  mocks.counts.mockResolvedValue([
    {
      sourceId: "s1",
      status: "processed",
      posts: 40,
      queued: 2,
      recent: 30,
      lastAt: "2026-12-22T08:00:00.000Z",
    },
    {
      sourceId: "s1",
      status: "irrelevant",
      posts: 10,
      queued: 0,
      recent: 0,
      lastAt: "2026-10-22T08:00:00.000Z",
    },
  ]);
  mocks.echo.mockResolvedValue({
    note: "",
    snapshot: {
      at: "",
      windowDays: 90,
      posts: 50,
      links: [],
      names: {},
      networks: [{ id: "n", outlets: [outletKey("Alpha Wire"), "other"], links: [] }],
    },
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const figure = (label: string) =>
  within(screen.getByText(label, { selector: "dt" }).parentElement!).getByRole("definition");

describe("the Sources page", () => {
  it("lists the broken first with the reason, and counts over the archive", async () => {
    render(<SourcesPage />);
    await waitFor(() => expect(figure("Active")).toHaveTextContent("1"));
    await screen.findByText("echo network");
    expect(figure("Broken")).toHaveTextContent("1");
    expect(figure("Gave a confirmed figure")).toHaveTextContent("0 of 2");
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Last new post"),
      "Broken · 1",
      expect.stringMatching(/Beta Post.*type not set.*HTTP 500, since 22 Dec 2026/),
      "Not broken · 1",
      expect.stringMatching(/Alpha Wire.*echo network.*Active.*7.*80%.*Ukraine/),
    ]);
    expect(screen.getByText(/Broken: the last fetch failed, or/)).toBeInTheDocument();
  });

  it("claims no number for the posts before they are counted, and says when they cannot be", async () => {
    let fail = (_: Error) => {};
    mocks.counts.mockReturnValue(new Promise((_, no) => (fail = no)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<SourcesPage />);
    expect(figure("Active")).toHaveTextContent("…");
    expect(figure("Broken")).toHaveTextContent("1");
    fail(new Error("down"));
    expect(await screen.findByText(/The archive could not be counted/)).toBeInTheDocument();
    expect(figure("Silent")).toHaveTextContent("not known");
  });

  it("does everything to a source from its sheet", async () => {
    render(<SourcesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Alpha Wire" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Alpha Wire" }));
    fireEvent.change(sheet.getByRole("combobox", { name: "Type of Alpha Wire" }), {
      target: { value: "" },
    });
    expect(mocks.update).toHaveBeenLastCalledWith("s1", { kind: undefined, profileBy: "analyst" });
    fireEvent.click(sheet.getByRole("switch", { name: "Fetch on schedule" }));
    expect(mocks.update).toHaveBeenLastCalledWith("s1", {
      autoSync: false,
      pausedUntil: undefined,
    });
    expect(sheet.getByRole("button", { name: "Sync now" })).toBeEnabled();
    fireEvent.click(sheet.getByRole("button", { name: "Sample" }));
    expect(mocks.nav).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "/intake",
        search: expect.objectContaining({ source: "Alpha Wire" }),
      }),
    );
    fireEvent.click(sheet.getByRole("button", { name: "Remove" }));
    expect(mocks.remove).toHaveBeenCalledWith("s1");
    const [, options] = mocks.toast.mock.calls[0]!;
    options.action.onClick();
    expect(mocks.add).toHaveBeenCalledWith(alpha);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
