import type { ScoreCounts } from "@/entities/drone/wilson";
import { serverServices } from "@/shared/infra/server-services.server";
import type { ReferenceCoverage } from "@/shared/infra/evaluation/evaluation";

export interface EvalReportRow {
  id: string;
  generatedAt: string;
  totalItems: number;
  f1: number;
  precision: number;
  recall: number;
  /** What the scores were counted from; absent when the report did not store it. */
  counts?: ScoreCounts;
  /** Absent on reports stored before the verified reference landed. */
  reference?: ReferenceCoverage;
}

export interface EvalKeyTrend {
  key: string;
  values: number[];
  dates: string[];
  /** What the newest value was counted from. */
  latest?: ScoreCounts;
}

const countsOf = (v: Record<string, unknown>): ScoreCounts | undefined => {
  const { tp, fp, fn } = v;
  return typeof tp === "number" && typeof fp === "number" && typeof fn === "number"
    ? { tp, fp, fn }
    : undefined;
};

export async function getEvalKeyTrends(limit = 20): Promise<EvalKeyTrend[]> {
  // The newest `limit` reports, oldest first for the sparkline. Ordering ascending before the
  // limit took the oldest ones, so the trend froze once there were more than `limit` reports.
  const rows = await serverServices().evaluation.newestReportsAscending(limit);
  const byKey = new Map<string, Omit<EvalKeyTrend, "key">>();
  for (const r of rows) {
    const rep = r.report;
    const perKey = (rep["perKey"] ?? {}) as Record<
      string,
      { f1: number } & Record<string, unknown>
    >;
    const date = r.generatedAt.toISOString();
    for (const [k, v] of Object.entries(perKey)) {
      const e = byKey.get(k) ?? { values: [], dates: [] };
      e.values.push(typeof v.f1 === "number" ? v.f1 : 0);
      e.dates.push(date);
      const latest = countsOf(v);
      if (latest) e.latest = latest;
      else delete e.latest;
      byKey.set(k, e);
    }
  }
  return [...byKey.entries()]
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => b.values.length - a.values.length)
    .slice(0, 12);
}

export async function getEvalReports(limit = 20): Promise<EvalReportRow[]> {
  const rows = await serverServices().evaluation.recentReports(limit);
  return rows.map((r) => {
    const rep = r.report;
    const summary = (rep["summary"] ?? {}) as Record<string, unknown>;
    const counts = countsOf(summary);
    const reference = rep["reference"] as ReferenceCoverage | undefined;
    return {
      id: r.id,
      generatedAt: r.generatedAt.toISOString(),
      totalItems: (rep["totalItems"] as number) ?? 0,
      f1: typeof summary["f1"] === "number" ? (summary["f1"] as number) : 0,
      precision: typeof summary["precision"] === "number" ? (summary["precision"] as number) : 0,
      recall: typeof summary["recall"] === "number" ? (summary["recall"] as number) : 0,
      ...(counts ? { counts } : {}),
      ...(reference && typeof reference.ratio === "number" ? { reference } : {}),
    };
  });
}
