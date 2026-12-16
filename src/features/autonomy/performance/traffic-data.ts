import type { PerformanceReport, TrafficRow } from "@/shared/contracts/ai-performance";
import { DAY_MS } from "@/entities/ops/ai-budget";
export const label = (r: TrafficRow) => r.provider + " / " + r.model;
const key = (r: TrafficRow) => JSON.stringify([r.provider, r.model]);
export type Unit = "raw" | "weighted";
export type Flow = "both" | "input" | "output";
export function amount(row: TrafficRow, unit: Unit, flow: Flow) {
  return (
    (flow === "output" ? 0 : unit === "raw" ? row.input : row.weightedInput) +
    (flow === "input" ? 0 : unit === "raw" ? row.output : row.weightedOutput)
  );
}
function top<T>(items: T[], value: (item: T) => number) {
  return [...items]
    .sort((a, b) => value(b) - value(a))
    .filter((item) => value(item) > 0)
    .slice(0, 5);
}
export function breakDown(report: PerformanceReport, provider: string, unit: Unit, flow: Flow) {
  const rows = report.traffic.filter((r) => !provider || r.provider === provider);
  const models = rows.filter((r) => r.day === null);
  const leaders = top(models, (r) => amount(r, unit, flow));
  const order = new Map(leaders.map((r, i) => [key(r), i]));
  const series = leaders.map(label);
  const today = Math.floor(report.asOf / DAY_MS);
  const days = Array.from({ length: report.days }, (_, i) => ({
    date: new Date((today - report.days + 1 + i) * DAY_MS).toISOString().slice(5, 10),
    values: Array<number>(6).fill(0),
  }));
  const purposes = new Map<string, number>();
  for (const row of rows) {
    if (!row.day || !row.purpose) continue;
    const date = days[Math.floor(Date.parse(row.day) / DAY_MS) - today + report.days - 1];
    const n = amount(row, unit, flow);
    if (!date || !n) continue;
    const index = order.get(key(row)) ?? 5;
    date.values[index] = (date.values[index] ?? 0) + n;
    if (index === 5) series[5] = "Other models";
    purposes.set(row.purpose, (purposes.get(row.purpose) ?? 0) + n);
  }
  const entries = Array.from(purposes, ([name, value]) => ({ name, value })).sort(
    (a, b) => b.value - a.value,
  );
  const slices = entries.slice(0, 5);
  if (entries.length > 5)
    slices.push({
      name: "Other purposes",
      value: entries.slice(5).reduce((a, r) => a + r.value, 0),
    });
  const sum = (f: (r: TrafficRow) => number) => models.reduce((n, r) => n + f(r), 0);
  return {
    models,
    days,
    series,
    slices,
    total: sum((r) => amount(r, unit, flow)),
    sent: sum((r) => r.sent),
    success: sum((r) => r.successes),
    timeouts: sum((r) => r.timeouts),
    incomplete: sum((r) => r.incomplete),
  };
}
