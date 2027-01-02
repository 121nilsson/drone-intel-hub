// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RulesPanel } from "@/features/evaluation/rules-panel";
import { RunEvaluationPanel } from "@/features/evaluation/run-evaluation-panel";
import { TestCorpusPanel } from "@/features/evaluation/test-corpus-panel";

const page = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  jobs: {
    triggerEvaluation: vi.fn(),
    triggerHarvest: vi.fn(),
    triggerAdjudication: vi.fn(),
    triggerRejectRule: vi.fn(),
    fetchRules: vi.fn(),
    fetchAutonomy: vi.fn(async () => null),
  },
}));
vi.mock("sonner", () => ({ toast: page.toast }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@/shared/infra/evaluation/evaluation.functions", () => ({
  triggerGitImport: vi.fn(),
  triggerActivateRule: vi.fn(),
  triggerMineRules: vi.fn(),
  triggerProposeRule: vi.fn(),
  triggerRunShadow: vi.fn(),
  triggerSandboxRule: vi.fn(),
  triggerShadowRule: vi.fn(),
  triggerSupervise: vi.fn(),
  ...page.jobs,
}));
vi.mock("@/shared/infra/use-services", () => ({
  useAttached: () => true,
  useCandidates: () => [],
  useServices: () => ({ candidates: { loaded: false } }),
}));

beforeEach(() => {
  page.toast.success.mockReset();
  page.toast.error.mockReset();
});
afterEach(cleanup);

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const error = async () => {
  await waitFor(() => expect(page.toast.error).toHaveBeenCalled());
  expect(page.toast.success).not.toHaveBeenCalled();
  return page.toast.error.mock.calls[0]![0] as string;
};
const held = { ran: false, reason: "lock held" };

describe("an evaluation job that did nothing", () => {
  it("is told as a failure with its reason, not as a run that found nothing", async () => {
    page.jobs.triggerEvaluation.mockResolvedValue(held);
    render(<RunEvaluationPanel onReport={() => {}} />);
    press("Run on server (save report)");
    expect(await error()).toMatch(/^Server evaluation failed: another evaluation is running/);
  });

  it("is told so for the harvest and the adjudication", async () => {
    page.jobs.triggerHarvest.mockResolvedValue({ ...held, inserted: 0, skipped: 0 });
    page.jobs.triggerAdjudication.mockResolvedValue({
      ran: false,
      reason: "no AI provider key",
      adjudicated: 0,
      inserted: 0,
    });
    render(<TestCorpusPanel />);
    press("Harvest corpus");
    expect(await error()).toMatch(/^Harvest failed: another evaluation is running/);
    page.toast.error.mockReset();
    await waitFor(() => screen.getByRole("button", { name: "Harvest corpus" }));
    press("Run adjudication");
    expect(await error()).toBe("Adjudication failed: no AI provider key");
  });

  it("still reports one that ran", async () => {
    page.jobs.triggerHarvest.mockResolvedValue({
      ran: true,
      reason: "ok",
      inserted: 3,
      skipped: 2,
    });
    render(<TestCorpusPanel />);
    press("Harvest corpus");
    await waitFor(() =>
      expect(page.toast.success).toHaveBeenCalledWith("Harvest: 3 new, 2 skipped"),
    );
  });

  it("does not call a rule rejected that the server left as it was", async () => {
    page.jobs.fetchRules.mockResolvedValue([
      { id: "r1", status: "shadow", kind: "add_stopword", language: "all", payload: {} },
    ]);
    page.jobs.triggerRejectRule.mockResolvedValue({ ok: false });
    render(<RulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    expect(await error()).toMatch(/^Reject: the rule was not changed/);
  });
});
