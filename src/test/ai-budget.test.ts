import { nextCooldown } from "@/shared/infra/ingest/provider-outage";
import { afterEach, expect, it, vi } from "vitest";
import { budgetPeriod, dailyBalance, reserveOutput } from "@/entities/ops/ai-budget";
import { budgetPolicy } from "@/shared/infra/ai-budget.server";

afterEach(() => vi.unstubAllEnvs());

it("counts a UTC day only at the account's own reset", () => {
  const reset = Date.parse("2026-12-14T00:00:00Z");
  expect(budgetPeriod(reset, 0)).toMatchObject({ daysLeft: 7, week: reset, day: reset });
  expect(budgetPeriod(reset - 1, 0)).toMatchObject({ daysLeft: 1, nextWeek: reset });
  expect(budgetPeriod(reset, 90)).toMatchObject({ daysLeft: 1, nextWeek: reset + 5400000 });
});

it("applies the reserve once and debits today's use once", () => {
  const use = { prior: 20_000_000, today: 5_000_000, raw: 0 };
  expect(dailyBalance(100_000_000, 5, 3, use, false)).toEqual({
    untracked: 0,
    allowance: 25_000_000,
    remaining: 20_000_000,
    weeklyRemaining: 70_000_000,
  });
  expect(dailyBalance(700, 0, 3, { ...use, prior: 0, today: 20 }, true)?.remaining).toBe(80);
  expect(dailyBalance(700, 0, 2, { ...use, prior: 20, today: 0 }, true, 400)?.remaining).toBe(140);
  expect(dailyBalance(0, 0, 3, use, false)?.remaining).toBe(0);
  expect(dailyBalance(null, 0, 3, use, false)).toBeNull();
});
it("switches to the route's measured P95 at twenty samples", () => {
  expect(reserveOutput(19, 4000) * 12).toBe(30000);
  expect(reserveOutput(20, 4000) * 12).toBe(48000);
  expect(reserveOutput(20, null)).toBe(2500);
});
it("keeps raw caps independent of weighted and free account limits", () => {
  expect(budgetPolicy("example")).toBeNull();
  vi.stubEnv("EXAMPLE_BUDGET_ACCOUNT", "sample");
  vi.stubEnv("AI_BUDGET_SAMPLE_WEEKLY_INPUT_TOKENS", "125000000");
  vi.stubEnv("EXAMPLE_DAILY_OUTPUT_TOKENS", "0");
  expect(budgetPolicy("example")).toMatchObject({
    weekly: { input: 125000000, output: null },
    daily: { input: null, output: 0 },
  });
  vi.stubEnv("AI_BUDGET_SAMPLE_TYPE", "free");
  expect(budgetPolicy("example")).toMatchObject({
    weekly: { input: null, output: null },
    daily: { output: 0 },
  });
  vi.stubEnv("EXAMPLE_DAILY_OUTPUT_TOKENS", "-1");
  expect(() => budgetPolicy("example")).toThrow("EXAMPLE_DAILY_OUTPUT_TOKENS");
});
it("never backs off past a budget reset and probes for early release", () => {
  const now = Date.parse("2026-12-13T23:59:00Z");
  expect(nextCooldown(null, now, "2026-12-14T00:00:00Z").until).toBe("2026-12-14T00:00:00.000Z");
  expect(nextCooldown(null, now, "2026-12-15T00:00:00Z")).toEqual(nextCooldown(null, now));
});
