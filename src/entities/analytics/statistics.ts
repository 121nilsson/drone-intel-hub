import { day, groups, ordered, point, quantile, stamp, sum, type Point } from "./charts";

import { bucket, type Resolution } from "./charts";
export type Comparison = { current: number; previous: number; resolution: Resolution };
export function alignSeries(active: Point[], previous: Point[], compare: Comparison) {
  const size = active[0]?.label.length;
  if (![7, 10, 13].includes(size ?? 0)) return [];
  const r: Resolution =
    size === 7 ? "month" : size === 13 ? "hour" : compare.resolution === "week" ? "week" : "day";
  const a = stamp(bucket(compare.current, r)),
    b = stamp(bucket(compare.previous, r));
  const months = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const delta = months(new Date(a)) - months(new Date(b));
  const aligned = previous.flatMap((p) => {
    if (active[0]?.series !== p.series) return [];
    const d = new Date(stamp(p.label));
    const at = r === "month" ? d.setUTCMonth(d.getUTCMonth() + delta) : d.getTime() + a - b;
    return [point(bucket(at, r), p.value, "Previous", { detail: "Compared " + p.label })];
  });
  return aligned;
}
const mean = (a: number[]) => sum(a) / a.length;
export function ranks(a: number[]) {
  const lookup = new Map<number, number>();
  const sorted = ordered(a);
  for (let i = 0; i < sorted.length;) {
    let j = i + 1;
    while (sorted[j] === sorted[i]) j++;
    lookup.set(sorted[i]!, (i + 1 + j) / 2);
    i = j;
  }
  return a.map((x) => lookup.get(x)!);
}
export function correlation(a: Point[], b: Point[], lag: number, rank: boolean) {
  const values = new Map(b.map((p) => [stamp(p.label), p.value]));
  const pairs = a.flatMap((p) => {
    const y = values.get(stamp(p.label) + lag * day);
    return y === undefined ? [] : [point(p.label, y, "", { x: p.value })];
  });
  const norm = (a: number[]) => {
    const x = rank ? ranks(a) : a,
      avg = mean(x);
    return x.map((t) => t - avg);
  };
  const x = norm(pairs.map((p) => p.x!)),
    y = norm(pairs.map((p) => p.value));
  const dot = (a: number[], b: number[]) => sum(a.map((t, i) => t * b[i]!));
  const r = dot(x, y) / Math.sqrt(dot(x, x) * dot(y, y));
  return { r: pairs.length >= 3 && Number.isFinite(r) ? r : null, pairs };
}
export function smooth(a: Point[], trend = false) {
  const x = a.map((p) => stamp(p.label)),
    y = a.map((p) => p.value),
    mx = mean(x),
    my = mean(y);
  const slope = sum(x.map((v, i) => (v - mx) * (y[i]! - my))) / sum(x.map((v) => (v - mx) ** 2));
  return a.flatMap((p, i) => {
    const v = trend ? my + (x[i]! - mx) * slope : mean(y.slice(Math.max(0, i - 6), i + 1));
    return Number.isFinite(v) ? [point(p.label, v, trend ? "Trend" : "Mean · 7 observations")] : [];
  });
}
export function anomalies(a: Point[]) {
  return a.filter((v, i) => {
    const prev = a.slice(Math.max(0, i - 84), i);
    const same = prev.filter(
      (p) => new Date(stamp(p.label)).getUTCDay() === new Date(stamp(v.label)).getUTCDay(),
    );
    const sample = (same.length >= 8 ? same : prev.slice(-28)).map((p) => p.value);
    if (sample.length < 8) return false;
    const median = quantile(ordered(sample), 0.5);
    const mad = quantile(ordered(sample.map((x) => Math.abs(x - median))), 0.5);
    return mad > 0 && Math.abs(v.value - median) > 3.5 * 1.4826 * mad;
  });
}
export function forecast(a: Point[], days = 7, ceiling = Infinity) {
  if (a.length < 5) return [];
  const last = a.at(-1)!,
    rates = ordered(
      a
        .slice(1)
        .map((p, i) => ((p.value - a[i]!.value) * day) / (stamp(p.label) - stamp(a[i]!.label))),
    );
  if (rates.length < 4) return [];
  return Array.from({ length: days }, (_, i) => {
    const project = (q: number) =>
      Math.min(ceiling, Math.max(0, last.value + quantile(rates, q) * (i + 1)));
    return point(
      new Date(stamp(last.label) + (i + 1) * day)
        .toISOString()
        .slice(0, last.label.length === 13 ? 13 : last.label.length > 13 ? 24 : 10),
      project(0.5),
      "Projection",
      { low: project(0.1), high: project(0.9) },
    );
  });
}
export const asSeries = (a: Point[]) =>
  groups(a, (p) => p.series ?? "").map(
    ([k, g]) => [k, g.sort((a, b) => a.label.localeCompare(b.label))] as const,
  );
