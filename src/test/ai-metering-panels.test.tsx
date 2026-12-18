// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AttemptPanel } from "@/features/autonomy/attempt-panel";
import { ModelTariffs } from "@/features/settings/model-tariffs";
import type { AttemptSummary } from "@/shared/contracts/ai-attempts";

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
  modelTariffs: vi.fn(async () => [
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
it("shows configured and default factors separately", async () => {
  render(<ModelTariffs />);
  expect((await screen.findAllByText("(configured)"))[0]?.parentElement?.textContent).toContain(
    "12×",
  );
  expect(screen.getAllByText("(default)")[0]?.parentElement?.textContent).toContain("1×");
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
