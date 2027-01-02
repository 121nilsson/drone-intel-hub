// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PasteDispatch } from "@/features/intake/paste-dispatch";

const state = vi.hoisted(() => ({ finish: [] as (() => void)[] }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => vi.fn() }));
vi.mock("@/shared/infra/sources/intake-fetch.functions", () => ({
  fetchIntakeArticle: vi.fn(),
  isBareUrl: () => false,
}));
vi.mock("@/shared/infra/use-services", () => ({
  useDispatches: () => [],
  useServices: () => ({
    settings: {},
    candidates: { loaded: true, load: async () => {} },
    tier1: { label: "one" },
    tier2: { label: "two" },
  }),
}));
vi.mock("@/shared/infra/ingest/pipeline", () => ({
  runTwoTier: () =>
    new Promise((resolve) =>
      state.finish.push(() =>
        resolve({ kind: "queued", candidate: { tier: 1, extraction: { confidence: 0.5 } } }),
      ),
    ),
}));

afterEach(cleanup);

/** Pastes a report and starts the reading, which waits for `state.finish`. */
async function start(text: string) {
  state.finish = [];
  render(<PasteDispatch openNow />);
  const box = await screen.findByLabelText<HTMLTextAreaElement>(/Dispatch text/);
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Ingest" }));
  await waitFor(() => expect(state.finish).toHaveLength(1));
  return box;
}

describe("pasting a report by hand", () => {
  it("keeps the next report pasted while the first is read", async () => {
    const box = await start("The first report");
    fireEvent.change(box, { target: { value: "The second report" } });
    await act(async () => state.finish[0]!());
    await screen.findByText(/Queued for triage/);
    expect(box.value).toBe("The second report");
  });

  it("empties the field when nothing else was typed", async () => {
    const box = await start("The first report");
    await act(async () => state.finish[0]!());
    await screen.findByText(/Queued for triage/);
    expect(box.value).toBe("");
  });
});
