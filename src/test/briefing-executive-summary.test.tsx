// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useExecutiveSummary } from "@/features/briefing/use-executive-summary";

const server = vi.hoisted(() => ({ fetch: vi.fn(), regenerate: vi.fn() }));
const svc = vi.hoisted(() => ({ verificationOnServer: true, summarizer: { summarize: vi.fn() } }));
vi.mock("@/shared/infra/briefing.functions", () => ({
  fetchBriefingSummary: server.fetch,
  regenerateBriefingSummary: server.regenerate,
}));
vi.mock("@/shared/infra/use-services", () => ({ useServices: () => svc }));

const OLD = { summary: "Written long ago.", generatedAt: 1_700_000_000_000 };
const from = (stored: typeof OLD | null, canWrite = true) => ({
  status: "server",
  stored,
  canWrite,
  daily: canWrite,
});
const open = (ready = true) =>
  renderHook(({ context, r }) => useExecutiveSummary(context, r), {
    initialProps: { context: "week", r: ready },
  });

beforeEach(() => {
  svc.verificationOnServer = true;
  svc.summarizer.summarize.mockReset().mockResolvedValue("Written in the browser.");
  server.fetch.mockReset().mockResolvedValue(from(OLD));
  server.regenerate.mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("opening the front page", () => {
  it("shows the stored summary before the week is read, however old, and writes none", async () => {
    const { result, rerender } = open(false);
    await waitFor(() => expect(result.current.summary?.summary).toBe(OLD.summary));
    expect(result.current).toMatchObject({ shared: true, daily: true, loading: false });
    rerender({ context: "a changed week", r: true });
    expect(server.fetch).toHaveBeenCalledTimes(1);
    expect(server.regenerate).not.toHaveBeenCalled();
    expect(svc.summarizer.summarize).not.toHaveBeenCalled();
  });

  it("writes none when the server has none yet, and says so", async () => {
    server.fetch.mockResolvedValue(from(null));
    const { result } = open();
    await waitFor(() => expect(result.current.missing).toBe(true));
    expect(server.regenerate).not.toHaveBeenCalled();
    expect(svc.summarizer.summarize).not.toHaveBeenCalled();
  });

  it("shows a storage failure and does not write one in the browser instead", async () => {
    server.fetch.mockRejectedValue(new Error("storage down"));
    const { result } = open();
    await waitFor(() => expect(result.current.error).toBe("storage down"));
    expect(svc.summarizer.summarize).not.toHaveBeenCalled();
  });
});

describe("the Regenerate button", () => {
  it("asks the server for a new one, and keeps the old on screen when that fails", async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.shared).toBe(true));
    server.regenerate.mockRejectedValueOnce(new Error("provider down"));
    act(() => result.current.regenerate());
    expect(result.current.generating).toBe(true);
    await waitFor(() => expect(result.current.error).toBe("provider down"));
    expect(result.current.summary?.summary).toBe(OLD.summary);

    server.regenerate.mockResolvedValueOnce({ summary: "New.", generatedAt: 1_800_000_000_000 });
    act(() => result.current.regenerate());
    await waitFor(() => expect(result.current.summary?.summary).toBe("New."));
    expect(result.current).toMatchObject({ error: null, generating: false, shared: true });
    expect(svc.summarizer.summarize).not.toHaveBeenCalled();
  });
});

describe("where the server cannot write one", () => {
  it("the browser does, over an old stored digest nobody would replace", async () => {
    server.fetch.mockResolvedValue(from(OLD, false));
    const { result } = open();
    await waitFor(() => expect(result.current.summary?.summary).toBe("Written in the browser."));
    expect(result.current).toMatchObject({ shared: false, daily: false, missing: false });
  });

  it("the browser does when the reader has gone on in browser storage", async () => {
    server.fetch.mockRejectedValue(new Error("storage down"));
    svc.verificationOnServer = false;
    const { result } = open();
    await waitFor(() => expect(result.current.summary?.summary).toBe("Written in the browser."));
    expect(result.current.error).toBeNull();
  });
});

describe("without a database", () => {
  beforeEach(() => void server.fetch.mockResolvedValue({ status: "no_db" }));

  it("the browser writes one when the week is read, and reuses it at the next visit", async () => {
    const first = open(false);
    await act(async () => {});
    expect(svc.summarizer.summarize).not.toHaveBeenCalled();
    first.rerender({ context: "week", r: true });
    await waitFor(() =>
      expect(first.result.current.summary?.summary).toBe("Written in the browser."),
    );
    expect(first.result.current).toMatchObject({ shared: false, generating: false });
    first.unmount();

    const second = open();
    await waitFor(() => expect(second.result.current.summary).not.toBeNull());
    expect(svc.summarizer.summarize).toHaveBeenCalledTimes(1);
    act(() => second.result.current.regenerate());
    await waitFor(() => expect(svc.summarizer.summarize).toHaveBeenCalledTimes(2));
    expect(server.regenerate).not.toHaveBeenCalled();
  });

  it("finishes a Regenerate when the week changes while it is written", async () => {
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.generating).toBe(false));
    await waitFor(() => expect(result.current.summary).not.toBeNull());
    svc.summarizer.summarize
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce("Written again.");
    act(() => result.current.regenerate());
    expect(result.current.generating).toBe(true);
    rerender({ context: "a changed week", r: true });
    await waitFor(() => expect(result.current.summary?.summary).toBe("Written again."));
    await waitFor(() => expect(result.current.generating).toBe(false));
  });
});
