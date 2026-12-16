import { DAY_MS, type Amounts, type BudgetStatus, type Direction } from "./ai-budget";

export interface WeekPoint extends Amounts {
  account: string;
  day: number;
}
export interface FleetRow {
  provider: string;
  account: string;
  free: boolean;
  active: boolean;
  error?: string;
  status?: BudgetStatus;
  weekly: Amounts<number | null>;
  raw: Amounts<number | null>;
  reservePercent: number;
  pauses: { model: string; until: string; reason: string }[];
  throttledUntil?: string;
}
export type Signal =
  | "Healthy"
  | "Warning"
  | "Throttled"
  | "Exhausted"
  | "Free"
  | "Estimated"
  | "Cooldown"
  | "Paused"
  | "No key"
  | "Uncapped";

export function signals(row: FleetRow): Signal[] {
  const labels: Signal[] = [];
  if (row.error) labels.push("Paused");
  if (!row.active) labels.push("No key");
  if (row.free) labels.push("Free");
  if (row.pauses.length) labels.push("Cooldown");
  if (row.throttledUntil) labels.push("Throttled");
  if (row.status) {
    const remaining = Object.values(row.status.limits);
    if (remaining.some((l) => l.daily?.remaining === 0 || l.rawRemaining === 0))
      labels.push("Exhausted");
    else if (
      (["input", "output"] as const).some((d) => {
        const { daily, rawRemaining } = row.status!.limits[d];
        return (
          (daily && daily.remaining <= daily.allowance * 0.2) ||
          (rawRemaining !== null && rawRemaining <= (row.raw[d] ?? 0) * 0.2)
        );
      })
    )
      labels.push("Warning");
    if (row.status.incomplete || row.status.estimated) labels.push("Estimated");
  }
  if (!labels.length) labels.push(row.status ? "Healthy" : "Uncapped");
  return labels;
}

/** Cumulative weighted debits on the account clock. Project the observed rate through reset. */
export function weekSeries(
  row: FleetRow,
  history: readonly WeekPoint[],
  now: number,
  direction: Direction,
) {
  const status = row.status,
    quota = row.weekly[direction];
  const balance = status?.limits[direction].daily;
  if (!status || !balance || quota === null) return null;
  const end = Date.parse(status.nextWeek),
    start = end - 7 * DAY_MS;
  const elapsed = Math.min(7, Math.max(0, (now - start) / DAY_MS));
  const days = Array<number>(7).fill(0);
  for (const point of history)
    if (point.account === row.account && point.day >= 0 && point.day < 7)
      days[point.day] = point[direction];
  const used = days.reduce((a, b) => a + b, 0);
  const reserve = (quota * row.reservePercent) / 100;
  const remaining = balance.weeklyRemaining;
  const untracked = balance.untracked ?? 0;
  const correction = status.limits[direction].correction ?? 0;
  const limit = quota === 0 ? 0 : Math.max(0, quota - reserve - untracked + correction);
  const observed = Math.min(
    elapsed,
    Math.max(0, (now - Math.max(start, status.trackedFrom ?? start)) / DAY_MS),
  );
  const forecast = observed > 0 ? used + (used / observed) * (7 - elapsed) : null;
  let total = 0;
  const firstDay = elapsed - observed;
  const points = [{ day: firstDay, actual: 0 as number | null, projected: null as number | null }];
  for (let i = Math.floor(firstDay); i < elapsed; i++) {
    total += days[i] ?? 0;
    const day = Math.min(elapsed, i + 1);
    points.push({ day, actual: total, projected: day === elapsed ? total : null });
  }
  if (elapsed < 7) points.push({ day: 7, actual: null, projected: forecast });
  return {
    used,
    quota,
    reserve,
    remaining,
    forecast,
    points,
    untracked,
    correction,
    limit,
    over: forecast !== null && forecast > limit,
  };
}
