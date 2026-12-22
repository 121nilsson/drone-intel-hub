import { nextCooldown } from "@/shared/infra/ingest/provider-outage";
import { afterEach, expect, it, vi } from "vitest";
import {
  budgetBlock,
  budgetPeriod,
  dailyBalance,
  reserveOutput,
  unlabelledShare,
} from "@/entities/ops/ai-budget";
import { automaticCandidate, budgetPolicy } from "@/shared/infra/ai-budget.server";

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
  expect(reserveOutput(20, 0)).toBe(2500);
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
it("never silently uncaps a mapped account even with a raw provider cap", () => {
  vi.stubEnv("EXAMPLE_BUDGET_ACCOUNT", "typo");
  vi.stubEnv("EXAMPLE_DAILY_INPUT_TOKENS", "1000");
  expect(() => budgetPolicy("example")).toThrow("Missing weekly quota");
  expect(automaticCandidate({ provider: "example", model: "m" })).toBe(false);
  vi.stubEnv("AI_BUDGET_TYPO_WEEKLY_OUTPUT_TOKENS", "0");
  expect(budgetPolicy("example")?.weekly.output).toBe(0);
});
it("distinguishes local skips and hard zero caps in both units", () => {
  const zero = dailyBalance(0, 0, 1, { prior: 0, today: 0, raw: 0 }, false, null, 100);
  const status = {
    account: "test",
    provider: "test",
    estimated: false,
    incomplete: 0,
    nextDay: "day",
    nextWeek: "week",
    limits: {
      input: { daily: null, rawRemaining: 1 },
      output: { daily: zero, rawRemaining: null as number | null },
    },
  };
  const raw = { input: 2, output: 0 };
  expect(budgetBlock(status, raw, { input: 1, output: 12 })).toMatchObject({
    scope: "account",
    oversized: false,
    direction: "output",
    retryAt: "week",
  });
  expect(budgetBlock(status, raw, { input: 1, output: 0 })).toMatchObject({
    scope: "provider",
    oversized: true,
    direction: "input",
  });
  status.limits.output.rawRemaining = 0;
  expect(budgetBlock(status, raw, { input: 1, output: 0 })).toMatchObject({
    scope: "provider",
    oversized: false,
    direction: "output",
  });
});
it("lets calls without a purpose use only their share of the day, and leaves the rest alone", () => {
  // A day's allowance of 1,000 with 300 used, 60 of it without a purpose.
  const daily = dailyBalance(1000, 0, 1, { prior: 0, today: 300, raw: 0 }, false);
  const status = {
    account: "relay",
    provider: "deeprelay",
    estimated: false,
    incomplete: 0,
    nextDay: "day",
    nextWeek: "week",
    limits: {
      input: { daily: null, rawRemaining: 500 },
      output: { daily, rawRemaining: null },
    },
  };
  const policy = { daily: { input: 1000, output: null }, unlabelledPercent: 10 };
  const used = (output: number, input = 0) =>
    unlabelledShare(status, policy, {
      weighted: { input: 0, output },
      raw: { input, output: 0 },
    });
  const factors = { input: 1, output: 1 };
  const ask = (output: number) => ({ input: 1, output });
  expect(budgetBlock(used(60), ask(40), factors)).toBeUndefined();
  expect(budgetBlock(used(60), ask(41), factors)).toMatchObject({ scope: "account" });
  expect(budgetBlock(used(100), ask(1), factors)).toMatchObject({
    direction: "output",
    oversized: false,
    retryAt: "day",
  });
  // The provider's own raw cap is shared out the same way.
  expect(budgetBlock(used(0, 100), ask(1), factors)).toMatchObject({ scope: "provider" });
  // A labelled call is admitted against the day itself, and the share never adds to what is left.
  expect(budgetBlock(status, ask(700), factors)).toBeUndefined();
  expect(
    unlabelledShare(
      status,
      { ...policy, unlabelledPercent: 100 },
      {
        weighted: { input: 0, output: 0 },
        raw: { input: 0, output: 0 },
      },
    ).limits.output.daily?.remaining,
  ).toBe(700);
});
it("reads the unlabelled share from the account's settings, 10 % unless set", () => {
  vi.stubEnv("EXAMPLE_BUDGET_ACCOUNT", "sample");
  vi.stubEnv("AI_BUDGET_SAMPLE_WEEKLY_OUTPUT_TOKENS", "1000");
  expect(budgetPolicy("example")?.unlabelledPercent).toBe(10);
  vi.stubEnv("AI_BUDGET_SAMPLE_UNLABELLED_PERCENT", "0");
  expect(budgetPolicy("example")?.unlabelledPercent).toBe(0);
  vi.stubEnv("AI_BUDGET_SAMPLE_UNLABELLED_PERCENT", "ten");
  expect(() => budgetPolicy("example")).toThrow("AI_BUDGET_SAMPLE_UNLABELLED_PERCENT");
});
