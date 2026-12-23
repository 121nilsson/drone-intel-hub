import { shareOf } from "./loop-shares";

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
  /** The most weighted output one day may use, whatever the week has left; null: the week decides. */
  dailyOutput: number | null;
  /** Share of the day's allowance that calls without a stated purpose may use together. */
  unlabelledPercent: number;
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

/**
 * The balance a call without a stated purpose is admitted against: the day's own, cut to the share
 * such calls may use together. Nothing in the app sends one; a script or an experiment does, and
 * on 2026-12-22 1,839 of them used 5.1 of the 7.9 million weighted output tokens the app had for
 * the day.
 * `used` is what they have spent today, weighted for the account and raw for the provider.
 */
export function unlabelledShare(
  status: BudgetStatus,
  policy: Pick<BudgetPolicy, "daily" | "unlabelledPercent">,
  used: Record<"weighted" | "raw", Amounts>,
): BudgetStatus {
  const left = (allowance: number, spent: number) =>
    Math.max(0, shareOf(allowance, policy.unlabelledPercent) - spent);
  const cut = (dir: Direction): BudgetStatus["limits"][Direction] => {
    const { daily, rawRemaining, ...rest } = status.limits[dir];
    const cap = policy.daily[dir];
    return {
      ...rest,
      daily: daily && {
        ...daily,
        remaining: Math.min(daily.remaining, left(daily.allowance, used.weighted[dir])),
      },
      rawRemaining:
        rawRemaining === null || cap === null
          ? rawRemaining
          : Math.min(rawRemaining, left(cap, used.raw[dir])),
    };
  };
  return { ...status, limits: { input: cut("input"), output: cut("output") } };
}

/** The day's balance held to a fixed most; the week's own is not touched. */
export function capDay(daily: ReturnType<typeof dailyBalance>, cap: number | null, today: number) {
  if (!daily || cap === null || daily.allowance <= cap) return daily;
  return {
    ...daily,
    allowance: cap,
    remaining: Math.min(daily.weeklyRemaining, Math.max(0, cap - today)),
  };
}

/**
 * The balance a loop's call is admitted against: the day's own, its output cut to the loop's share
 * (loop-shares.ts). `used` is the weighted output the loop has spent today. An account without a
 * weekly output quota has no day to share out and is returned as it is.
 */
export function cutToLoop(status: BudgetStatus, percent: number, used: number): BudgetStatus {
  const { daily, ...rest } = status.limits.output;
  if (!daily) return status;
  const left = Math.max(0, shareOf(daily.allowance, percent) - used);
  return {
    ...status,
    limits: {
      ...status.limits,
      output: { ...rest, daily: { ...daily, remaining: Math.min(daily.remaining, left) } },
    },
  };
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
