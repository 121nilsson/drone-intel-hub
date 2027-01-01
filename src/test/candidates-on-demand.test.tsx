// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Candidate } from "@/entities/drone/types";
import type { DocumentStore } from "@/shared/contracts/store";
import { ServicesProvider } from "@/shared/infra/services";
import { LocalCandidateRepository } from "@/shared/infra/storage/local-repository";
import { useCandidates, useCandidatesStatus, useServices } from "@/shared/infra/use-services";

const { getStoreStatus, storeLoadPage } = vi.hoisted(() => ({
  getStoreStatus: vi.fn(),
  storeLoadPage: vi.fn(),
}));
vi.mock("@/shared/infra/storage/store.functions", () => ({
  getStoreStatus,
  storeLoadPage,
  storeSeed: vi.fn().mockResolvedValue({ ok: true }),
  storePut: vi.fn(),
  storeRemove: vi.fn(),
  storeClaim: vi.fn(),
  storeRelease: vi.fn(),
}));

const candidate = (id: string) => ({ id, status: "pending" }) as Candidate;
const page = (items: { id: string }[]) =>
  JSON.stringify({
    initialized: true,
    items: items.map((doc) => ({ doc, rev: 3 })),
    hasMore: false,
  });

function storeWith(load: () => Promise<unknown>) {
  const put = vi.fn().mockResolvedValue(4);
  return { store: { load, put } as unknown as DocumentStore, put };
}

/**
 * The candidates are the largest collection by far and few pages read them, so a page load must not
 * wait for them. The risk is the opposite one: code that reads the empty list before they are here
 * would take "not loaded" for "none", and promote a name an analyst has rejected.
 */
describe("candidates loaded on demand", () => {
  it("refuses to answer or write before they are loaded", async () => {
    const load = vi.fn().mockResolvedValue([{ doc: candidate("a"), rev: 3 }]);
    const { store, put } = storeWith(load);
    const repo = new LocalCandidateRepository();
    repo.attachLater(store);

    expect(load).not.toHaveBeenCalled();
    expect(repo.loaded).toBe(false);
    expect(() => repo.list()).toThrow(/not been loaded/);
    expect(() => repo.add(candidate("b"))).toThrow(/not been loaded/);
    expect(() => repo.update("a", { status: "discarded" })).toThrow(/not been loaded/);
    expect(() => repo.remove("a")).toThrow(/not been loaded/);
    expect(put).not.toHaveBeenCalled();

    await Promise.all([repo.load(), repo.load()]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(repo.list().map((c) => c.id)).toEqual(["a"]);
    repo.update("a", { status: "discarded" });
    await repo.flush();
    expect(put).toHaveBeenCalledWith("candidates", expect.objectContaining({ id: "a" }), 3);
  });

  it("can be asked again after a failed read", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockResolvedValue([{ doc: candidate("a"), rev: 0 }]);
    const repo = new LocalCandidateRepository();
    repo.attachLater(storeWith(load).store);

    await expect(repo.load()).rejects.toThrow("connection lost");
    expect(repo.loaded).toBe(false);
    await repo.load();
    expect(repo.list()).toHaveLength(1);
  });

  it("is not refreshed in a tab that never loaded them", async () => {
    const load = vi.fn();
    const repo = new LocalCandidateRepository();
    repo.attachLater(storeWith(load).store);
    await repo.reload();
    expect(load).not.toHaveBeenCalled();
  });
});

/** A removal from a dossier hours after the Queue was open has to know of the candidates since. */
describe("a page that asks again much later", () => {
  it("waits until the candidates are up to date", async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      getStoreStatus.mockReset().mockResolvedValue({ postgres: true, revisions: false });
      const answers: ((text: string) => void)[] = [];
      storeLoadPage
        .mockReset()
        .mockImplementation(({ data }: { data: { c: string } }) =>
          data.c === "candidates"
            ? new Promise<string>((resolve) => answers.push(resolve))
            : Promise.resolve(page([])),
        );
      const view = render(<Shell queue />, { wrapper: ServicesProvider });
      await waitFor(() => expect(answers).toHaveLength(1));
      await act(async () => answers[0]!(page([candidate("a")])));
      await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("ready 1"));

      view.rerender(<Shell queue={false} />);
      now += 3_600_000;
      view.rerender(<Shell queue />);
      expect(screen.getByTestId("queue").textContent).toBe("loading 1");
      await waitFor(() => expect(answers).toHaveLength(2));
      await act(async () => answers[1]!(page([candidate("b"), candidate("a")])));
      await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("ready 2"));
    } finally {
      clock.mockRestore();
    }
  });

  it("is ready again once a later refresh succeeds after a failed one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      getStoreStatus.mockReset().mockResolvedValue({ postgres: true, revisions: false });
      let offline = false;
      storeLoadPage
        .mockReset()
        .mockImplementation(({ data }: { data: { c: string } }) =>
          data.c !== "candidates"
            ? Promise.resolve(page([]))
            : offline
              ? Promise.reject(new Error("offline"))
              : Promise.resolve(page([candidate("a")])),
        );
      const view = render(<Shell queue />, { wrapper: ServicesProvider });
      await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("ready 1"));
      view.rerender(<Shell queue={false} />);
      now += 3_600_000;
      offline = true;
      view.rerender(<Shell queue />);
      await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("failed 1"));

      offline = false;
      await act(async () => void window.dispatchEvent(new Event("focus")));
      await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("ready 1"));
    } finally {
      clock.mockRestore();
    }
  });
});

function Shell({ queue }: { queue: boolean }) {
  const { attached } = useServices();
  return (
    <div>
      <span data-testid="attached">{String(attached)}</span>
      {queue && <Queue />}
    </div>
  );
}
function Queue() {
  const status = useCandidatesStatus();
  return (
    <span data-testid="queue">
      {status} {useCandidates().length}
    </span>
  );
}
const asked = () => storeLoadPage.mock.calls.map(([call]) => call.data.c as string);

describe("page start", () => {
  beforeEach(() => {
    localStorage.clear();
    getStoreStatus.mockReset().mockResolvedValue({ postgres: true, revisions: true });
    storeLoadPage.mockReset();
  });

  it("opens without the candidates and reads them when a page asks", async () => {
    let answer = (_: string) => {};
    storeLoadPage.mockImplementation(({ data }: { data: { c: string } }) =>
      data.c === "candidates"
        ? new Promise<string>((resolve) => (answer = resolve))
        : Promise.resolve(page([])),
    );
    const view = render(<Shell queue={false} />, { wrapper: ServicesProvider });
    await waitFor(() => expect(screen.getByTestId("attached").textContent).toBe("true"));
    expect(asked()).toContain("drones");
    expect(asked()).not.toContain("candidates");

    view.rerender(<Shell queue />);
    await waitFor(() => expect(asked()).toContain("candidates"));
    expect(screen.getByTestId("queue").textContent).toBe("loading 0");
    await act(async () => answer(page([candidate("a")])));
    await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("ready 1"));
  });

  it("says so when they cannot be read, and keeps the rest of the app open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    storeLoadPage.mockImplementation(({ data }: { data: { c: string } }) =>
      data.c === "candidates" ? Promise.reject(new Error("timeout")) : Promise.resolve(page([])),
    );
    render(<Shell queue />, { wrapper: ServicesProvider });
    await waitFor(() => expect(screen.getByTestId("queue").textContent).toBe("failed 0"));
    expect(screen.getByTestId("attached").textContent).toBe("true");
  });
});
