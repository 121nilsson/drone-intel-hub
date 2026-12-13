import { describe, expect, it } from "vitest";
import { decidedStillNeeded, overBudgetReason } from "@/entities/drone/verifier-controls";

/**
 * A stratum whose bound is over the budget is either a reader that errs too often or one with too
 * few decided answers to show that it does not. The Autonomy page showed both as "Over budget",
 * so "0 of 22 (12.7 %) · Over budget" read as a reader that errs.
 */
describe("why a stratum is over budget", () => {
  it("calls a clean record that only lacks answers short, and says how many more it needs", () => {
    const reason = overBudgetReason(22, 0);
    expect(reason).toEqual({ kind: "short", more: decidedStillNeeded(22, 0) });
    // The one-sided 95 % bound with no errors reaches 5 % at 59 decided answers.
    expect(reason.kind === "short" && reason.more).toBe(37);
  });

  it("calls a rate over the budget a rate, however few answers it rests on", () => {
    expect(overBudgetReason(40, 3)).toEqual({ kind: "rate" });
    expect(overBudgetReason(22, 2)).toEqual({ kind: "rate" });
  });

  it("calls a low rate with a wide bound short, not over", () => {
    expect(overBudgetReason(40, 1).kind).toBe("short");
  });
});
