// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AttemptPanel } from "@/features/autonomy/performance/attempt-panel";
import { ModelTariffs } from "@/features/autonomy/performance/model-tariffs";
import type { AttemptSummary, ModelTariff } from "@/shared/contracts/ai-attempts";

const row: AttemptSummary = {
  provider: "test",
  account: "relay",
  model: "m",
  tier: "tier2",
  purpose: "entailment",
  kind: "first",
  band: "small",
  callerFunded: false,
  sent: 2,
  successes: 1,
  timeouts: 1,
  mismatches: 1,
  unknown: 1,
  input: 2,
  output: 1,
  weightedInput: 24,
  weightedOutput: 12,
  mean: 30000,
  p50: 30000,
  p95: 30000,
};
const svc = {
  attemptReport: vi.fn(async () => ({
    available: true,
    accounts: [{ account: "relay", input: 1000, output: 100 }],
    rows: [
      row,
      { ...row, kind: "retry" },
      { ...row, callerFunded: true },
      { ...row, purpose: "extraction_tier2" },
    ],
  })),
  modelTariffs: vi.fn(async (): Promise<ModelTariff[]> => [
    {
      provider: "test",
      model: "m",
      account: "relay",
      roles: ["Verifier"],
      input: 1,
      output: 12,
      inputSource: "default",
      outputSource: "configured",
    },
  ]),
};
vi.mock("@/shared/infra/use-services", () => ({ useServices: () => svc }));
it("shows input and output weights apart when they differ, with where each came from", async () => {
  render(<ModelTariffs />);
  const cell = (await screen.findByText("Verifier")).closest("tr")!;
  expect(cell.textContent).toContain("In 1× default, out 12× configured");
});
it("folds free models into one row and keeps a paused provider in view", async () => {
  svc.modelTariffs.mockResolvedValueOnce([
    {
      provider: "groq",
      model: "a",
      account: "groq",
      roles: ["Tier 1"],
      input: 0,
      output: 0,
      inputSource: "free",
      outputSource: "free",
    },
    {
      provider: "nvidia",
      model: "b",
      account: "nvidia",
      roles: ["Tier 2"],
      input: 0,
      output: 0,
      inputSource: "free",
      outputSource: "free",
      budgetInvalid: true,
    },
  ]);
  render(<ModelTariffs />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Provider paused");
  expect(screen.getByRole("button", { name: /1 free model/ })).toBeTruthy();
  expect(screen.queryByText("Tier 1")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /1 free model/ }));
  expect(screen.getByText("Tier 1")).toBeTruthy();
});
it("totals filtered reader traffic separately from extraction and caller keys", async () => {
  render(<AttemptPanel />);
  await screen.findByText("Verification spend");
  expect(screen.getByText("Output 24 · 24%")).toBeTruthy();
  expect(screen.getAllByText("30.0 s").length).toBeGreaterThan(0);
  fireEvent.change(screen.getByRole("combobox", { name: /Attempt/ }), {
    target: { value: "first" },
  });
  expect(screen.getByText("Output 12 · 12%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Current week" }));
  await waitFor(() => expect(svc.attemptReport).toHaveBeenLastCalledWith("week"));
});
