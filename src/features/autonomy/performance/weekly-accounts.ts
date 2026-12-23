import { directions, type Direction } from "@/entities/ops/ai-budget";
import { weekSeries, type FleetRow } from "@/entities/ops/ai-performance";
import type { PerformanceReport } from "@/shared/contracts/ai-performance";

/** The accounts with a weekly budget, each once: providers can share one. */
export function budgetAccounts(report: Pick<PerformanceReport, "fleet">): FleetRow[] {
  return [
    ...new Map(
      report.fleet
        .filter((r) => r.status && (r.weekly.input !== null || r.weekly.output !== null))
        .map((r) => [r.account, r]),
    ).values(),
  ];
}

export interface WeekUse {
  account: string;
  direction: Direction;
  used: number;
  quota: number;
  /** Used over quota; null for a quota of zero, which allows nothing. */
  share: number | null;
  /** At this pace the week ends above what is left to spend. */
  over: boolean;
  resets: string;
}

/** What each account has used of its week, as the weekly chart counts it. */
export function weekUses(report: PerformanceReport): WeekUse[] {
  return budgetAccounts(report).flatMap((row) =>
    directions.flatMap((direction) => {
      const s = weekSeries(row, report.week, report.asOf, direction);
      return s && row.status
        ? [
            {
              account: row.account,
              direction,
              used: s.used,
              quota: s.quota,
              share: s.quota ? s.used / s.quota : null,
              over: s.over,
              resets: row.status.nextWeek,
            },
          ]
        : [];
    }),
  );
}
