// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settledFacts } from "@/entities/drone/settled-facts";
import type { Candidate } from "@/entities/drone/types";
import { IntakePage } from "@/features/intake/intake-page";
import { ServicesProvider } from "@/shared/infra/services";

const fns = vi.hoisted(() => ({
  getStoreStatus: vi.fn(),
  storeLoadPage: vi.fn(),
  storeLoadDocument: vi.fn(),
  storeLoadDocuments: vi.fn(),
  storeQueueVersions: vi.fn(),
  storeSettledFacts: vi.fn(),
  storePut: vi.fn(),
  storeLoadVersions: vi.fn(),
}));
vi.mock("@/shared/infra/storage/store.functions", () => ({
  ...fns,
  storeSeed: vi.fn().mockResolvedValue({ ok: true }),
  storeRemove: vi.fn(),
  storeClaim: vi.fn(),
  storeRelease: vi.fn(),
  fetchQueueFlow: vi.fn().mockResolvedValue(null),
  fetchReadingCounts: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/shared/infra/autonomy/switches.functions", () => ({
  fetchSwitches: async () => ({ switches: [] }),
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ children }: { children?: unknown }) => <a href="/">{children as string}</a>,
}));

const candidate = (id: string, name: string, over: Partial<Candidate> = {}): Candidate => ({
  id,
  raw: `${name} was seen.`,
  source: `Outlet ${id} · https://example.com/${id}`,
  createdAt: new Date().toISOString(),
  tier: 2,
  extraction: {
    name,
    aliases: [],
    operators: [],
    specs: [],
    rfBands: [],
    confidence: 0.7,
    rationale: "",
    metadata: { schemaVersion: 2, engine: "combined", analyzedAt: "" },
  },
  status: "pending",
  ...over,
});
const aside = candidate("c-old", "Kestrel", {
  status: "discarded",
  resolvedBy: "auto",
  agedOut: { at: "2026-12-20T00:00:00Z", reason: "uncorroborated" },
});

let rows: Map<string, { doc: Candidate; rev: number; version: string }>;

beforeEach(() => {
  localStorage.clear();
  rows = new Map(
    [candidate("c-new", "Vampire"), aside].map((doc) => [doc.id, { doc, rev: 0, version: "0.1" }]),
  );
  fns.getStoreStatus.mockResolvedValue({ postgres: true, revisions: true });
  fns.storeLoadPage.mockImplementation(async () =>
    JSON.stringify({ initialized: true, items: [], hasMore: false }),
  );
  fns.storeQueueVersions.mockImplementation(async () =>
    JSON.stringify(
      [...rows.values()].filter((r) => r.doc.status === "pending").map((r) => [r.doc.id, "0.1"]),
    ),
  );
  fns.storeLoadDocuments.mockImplementation(async ({ data }: { data: { ids: string[] } }) =>
    JSON.stringify({ items: data.ids.map((id) => rows.get(id)), rest: [] }),
  );
  fns.storeLoadDocument.mockImplementation(async ({ data }: { data: { id: string } }) =>
    JSON.stringify(rows.get(data.id) ?? null),
  );
  fns.storeSettledFacts.mockImplementation(async () =>
    JSON.stringify(settledFacts([...rows.values()].map((r) => r.doc))),
  );
  fns.storePut.mockImplementation(async ({ data }: { data: { doc: Candidate } }) => {
    rows.set(data.doc.id, { doc: data.doc, rev: 1, version: "1.2" });
    return { ok: true, rev: 1 };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = () => render(<IntakePage onPageChange={() => {}} />, { wrapper: ServicesProvider });
const candidatePages = () =>
  fns.storeLoadPage.mock.calls.filter(([call]) => call.data.c === "candidates");

describe("the Queue page", () => {
  it("opens on the waiting candidates without fetching the settled ones", async () => {
    open();
    expect(await screen.findByText("Waiting for a second outlet")).toBeInTheDocument();
    expect(screen.getByText("Set aside by the system")).toBeInTheDocument();
    expect(candidatePages()).toEqual([]);
    expect(fns.storeLoadVersions).not.toHaveBeenCalled();
    const read = fns.storeLoadDocuments.mock.calls.flatMap(([call]) => call.data.ids);
    expect(read).toEqual(["c-new"]);
  });

  it("returns one that was set aside to the queue", async () => {
    open();
    fireEvent.click(await screen.findByText("Set aside by the system"));
    fireEvent.click(await screen.findByRole("button", { name: "Return to queue" }));
    await waitFor(() => expect(rows.get("c-old")?.doc.status).toBe("pending"));
    // The stored document was changed, not the outline of it the page holds.
    expect(rows.get("c-old")?.doc.raw).toBe("Kestrel was seen.");
    expect(rows.get("c-old")?.doc.agedOut).toBeUndefined();
    await waitFor(() => expect(screen.queryByText("Set aside by the system")).toBeNull());
  });

  it("leaves one that was settled meanwhile as it is", async () => {
    open();
    fireEvent.click(await screen.findByText("Set aside by the system"));
    const give = await screen.findByRole("button", { name: "Return to queue" });
    rows.set("c-old", { doc: { ...aside, status: "promoted" }, rev: 1, version: "1.9" });
    fireEvent.click(give);
    await waitFor(() => expect(fns.storeLoadDocument).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Set aside by the system")).toBeNull());
    expect(fns.storePut).not.toHaveBeenCalled();
  });

  it("says so when the queue cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fns.storeQueueVersions.mockRejectedValue(new Error("timeout"));
    open();
    expect(await screen.findByText(/could not be read from the storage/)).toBeInTheDocument();
  });
});
