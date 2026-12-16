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
  // A zero observation cannot guarantee the next completion will be empty.
  return samples >= 20 && p95 !== null && p95 > 0 ? p95 : 2500;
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
  const opening = weekly === 0 ? 0 : Math.max(0, spendable - usage.prior - untracked + correction);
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
  trackedFrom?: number;
  limits: Amounts<{
    daily: ReturnType<typeof dailyBalance>;
    rawRemaining: number | null;
    correction?: number;
  }>;
}

/** Exhaustion takes precedence over an oversized request in the other direction. */
export function budgetBlock(status: BudgetStatus, raw: Amounts, factors: Amounts) {
  let oversized:
    | { direction: Direction; scope: "provider" | "account"; oversized: boolean; retryAt: string }
    | undefined;
  for (const direction of directions) {
    const { daily, rawRemaining } = status.limits[direction];
    if (rawRemaining === 0)
      return { direction, scope: "provider" as const, oversized: false, retryAt: status.nextDay };
    if (rawRemaining !== null && raw[direction] > rawRemaining)
      oversized ??= { direction, scope: "provider", oversized: true, retryAt: status.nextDay };
    if (!daily || factors[direction] === 0) continue;
    const weighted = raw[direction] * factors[direction];
    const retryAt = daily.weeklyRemaining === 0 ? status.nextWeek : status.nextDay;
    if (daily.remaining === 0)
      return { direction, scope: "account" as const, oversized: false, retryAt };
    if (weighted > daily.remaining)
      oversized ??= {
        direction,
        scope: "account",
        oversized: true,
        retryAt: weighted > daily.weeklyRemaining ? status.nextWeek : status.nextDay,
      };
  }
  return oversized;
}
