// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { DeleteSystem } from "@/features/dossier/delete-system";
import { RunEvaluationPanel } from "@/features/evaluation/run-evaluation-panel";
import { SourcesPage } from "@/features/sources/sources-page";

/**
 * The pages that read or write the candidates without being the queue. Each must fetch them first:
 * they are not loaded at startup (candidates-on-demand.test.tsx).
 */
const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const order: string[] = [];
  let finish = { ok: () => {}, fail: (_: Error) => {} };
  const items = [{ id: "c1" }];
  const candidates = {
    loaded: false,
    subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    list: () => {
      if (!candidates.loaded) throw new Error("not loaded");
      return items;
    },
    load: vi.fn(() => {
      order.push("load");
      return new Promise<void>((resolve, reject) => {
        finish = {
          ok: () => {
            candidates.loaded = true;
            listeners.forEach((f) => f());
            resolve();
          },
          fail: reject,
        };
      });
    }),
  };
  return {
    order,
    candidates,
    ok: () => finish.ok(),
    fail: (e: Error) => finish.fail(e),
    impact: vi.fn(() => ({ discarded: 3, unlinked: 0, dispatches: 0 })),
    evaluate: vi.fn(async () => ({ totalItems: 1 })),
    process: vi.fn(async () => {
      order.push("process");
      return { processed: 0, leased: 0, remaining: 0 };
    }),
    none: [] as unknown[],
    posts: [
      { id: "p1", sourceId: "s", status: "pending", text: "", createdAt: "2026-12-22T00:00:00Z" },
    ] as unknown[],
  };
});

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: () => null,
  useNavigate: () => vi.fn(),
}));
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/shared/infra/services-context", async (original) => {
  const { createContext } = await import("react");
  return {
    ...(await original<object>()),
    Ctx: createContext({
      attached: true,
      candidates: mocks.candidates,
      seed: { candidates: mocks.none, drones: [], sources: mocks.none, dispatches: mocks.none },
      drones: { subscribe: () => () => {}, list: () => mocks.none, catalogue: () => mocks.none },
      sources: { subscribe: () => () => {}, list: () => mocks.none },
      dispatches: { subscribe: () => () => {}, list: () => mocks.posts },
      catalog: { removalImpact: mocks.impact },
      settings: {},
      heuristic: {},
    }),
  };
});
vi.mock("@/shared/infra/evaluation/evaluation", async (original) => ({
  ...(await original<object>()),
  evaluateHeuristic: mocks.evaluate,
}));
vi.mock("@/shared/infra/ingest/auto-ingest", async (original) => ({
  ...(await original<object>()),
  processPending: mocks.process,
}));
vi.mock("@/shared/infra/storage/store.functions", async (original) => ({
  ...(await original<object>()),
  fetchPostsBySource: async () => [],
  getStoreStatus: async () => ({ postgres: false }),
}));
vi.mock("@/shared/infra/sources/echo-network.functions", () => ({
  fetchEchoNetworks: async () => ({ note: "" }),
}));
vi.mock("@/shared/infra/sources/source-sync.functions", () => ({
  getSyncState: async () => null,
  triggerAutoSync: vi.fn(),
}));

beforeEach(() => {
  mocks.candidates.loaded = false;
  mocks.order.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a page that uses the candidates loads them first", () => {
  const drone = { id: "x", name: "Wrong entry", specs: [] } as unknown as Drone;

  it("cannot confirm a removal before it knows which candidates it discards", async () => {
    render(<DeleteSystem drone={drone} onCancel={() => {}} />);
    const confirm = screen.getByRole("button", { name: "Confirm delete" });
    expect(confirm).toBeDisabled();
    expect(mocks.impact).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.candidates.load).toHaveBeenCalled());
    mocks.ok();
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(screen.getByText(/3 candidates marked discarded/)).toBeInTheDocument();
  });

  it("keeps a removal shut and says why when they cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<DeleteSystem drone={drone} onCancel={() => {}} />);
    await waitFor(() => expect(mocks.candidates.load).toHaveBeenCalled());
    mocks.fail(new Error("timeout"));
    expect(await screen.findByText(/cannot be deleted now/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm delete" })).toBeDisabled();
  });

  it("evaluates the stored candidates, not the empty list from before they came", async () => {
    const onReport = vi.fn();
    render(<RunEvaluationPanel onReport={onReport} />);
    expect(mocks.candidates.load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Run evaluation" }));
    await waitFor(() => expect(mocks.candidates.load).toHaveBeenCalled());
    expect(mocks.evaluate).not.toHaveBeenCalled();
    mocks.ok();
    await waitFor(() => expect(onReport).toHaveBeenCalled());
    expect(mocks.evaluate).toHaveBeenCalledWith(
      [{ id: "c1" }],
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it("analyses no post on the Sources page before they are here, and none when they fail", async () => {
    render(<SourcesPage />);
    const start = async () => {
      const button = (await screen.findAllByRole("button")).find((b) =>
        /^Analyse queue/.test(b.textContent ?? ""),
      );
      expect(button, "the Analyse queue button").toBeDefined();
      fireEvent.click(button!);
    };
    fireEvent.mouseDown(screen.getByRole("tab", { name: /collect/i }), { button: 0 });
    await start();
    await waitFor(() => expect(mocks.order).toEqual(["load"]));
    mocks.fail(new Error("timeout"));
    expect(await screen.findByText(/candidates could not be loaded \(timeout\)/)).toBeVisible();
    expect(mocks.process).not.toHaveBeenCalled();

    await start();
    await waitFor(() => expect(mocks.order).toEqual(["load", "load"]));
    mocks.ok();
    await waitFor(() => expect(mocks.order).toEqual(["load", "load", "process"]));
  });
});
