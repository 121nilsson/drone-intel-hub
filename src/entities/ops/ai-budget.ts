/** Balances are independent in each direction. UTC weeks start on the configured minute. */
export const directions = ["input", "output"] as const;
export type Direction = (typeof directions)[number];
export type Amounts<T = number> = Record<Direction, T>;
export const DAY_MS = 86400000;

export function budgetPeriod(now: number, resetMinute: number) {
  const offset = (resetMinute + 4 * 1440) * 60000; // Unix epoch was Thursday
  const week = Math.floor((now - offset) / (7 * DAY_MS)) * 7 * DAY_MS + offset;
  const elapsed = Math.floor((now - week) / DAY_MS);
  const day = week + elapsed * DAY_MS;
  return { week, day, daysLeft: 7 - elapsed, nextDay: day + DAY_MS, nextWeek: week + 7 * DAY_MS };
}

export function reserveOutput(samples: number, p95: number | null) {
  return samples >= 20 && p95 !== null ? p95 : 2500;
}

export interface BudgetUsage {
  prior: number;
  today: number;
  raw: number;
}

export function dailyBalance(
  weekly: number | null,
  reservePercent: number,
  daysLeft: number,
  usage: BudgetUsage,
  estimated: boolean,
  initialGap: number | null = null,
  correction = 0,
) {
  if (weekly === null) return null;
  const spendable = (weekly * (100 - reservePercent)) / 100;
  // Estimate missing history once. Unused capacity carries forward on later days.
  const untracked = estimated
    ? (initialGap ?? Math.max(0, (spendable * (7 - daysLeft)) / 7 - usage.prior))
    : 0;
  const opening = Math.max(0, spendable - usage.prior - untracked + correction);
  const allowance = Math.floor(opening / daysLeft);
  return {
    untracked,
    allowance,
    remaining: Math.max(0, allowance - usage.today),
    weeklyRemaining: Math.max(0, opening - usage.today),
  };
}

export interface BudgetPolicy {
  provider: string;
  account: string;
  resetMinute: number;
  weekly: Amounts<number | null>;
  daily: Amounts<number | null>;
  reservePercent: number;
}

export interface BudgetStatus {
  account: string;
  provider: string;
  estimated: boolean;
  incomplete: number;
  nextDay: string;
  nextWeek: string;
  limits: Amounts<{
    daily: ReturnType<typeof dailyBalance>;
    rawRemaining: number | null;
  }>;
}
