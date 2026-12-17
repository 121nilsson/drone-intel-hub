export const sections = [
  "Overview",
  "Reporting",
  "Sources",
  "Catalog",
  "Evidence",
  "Autonomy",
  "AI & Models",
  "Media",
  "Pipeline",
  "Evaluation",
  "Infrastructure",
] as const;
export const day = 86400000;
export type Resolution = "hour" | "day" | "week" | "month";
export interface Query {
  section: number;
  start: number;
  end: number;
  resolution: Resolution;
  filter: string;
  metric: string;
}
export interface Point {
  label: string;
  value: number;
  series?: string;
  x?: number;
  n?: number;
  low?: number;
  high?: number;
  detail?: string;
}
export type Form =
  | "line"
  | "area"
  | "column"
  | "calendar"
  | "clock"
  | "matrix"
  | "bar"
  | "box"
  | "scatter"
  | "stack"
  | "graph"
  | "pareto"
  | "waterfall"
  | "flow"
  | "survival"
  | "race"
  | "tree"
  | "interval"
  | "pair"
  | "gantt"
  | "bullet"
  | "donut";
export interface Chart {
  id: number;
  title: string;
  form: Form;
  unit: string;
  basis: string;
  points: Point[];
  time: boolean;
}
export interface Report {
  charts: Chart[];
  notices: string[];
  choices: string[];
  events: { at: number; label: string }[];
}
export const empty = (): Report => ({ charts: [], notices: [], choices: [], events: [] });
export function point(
  label: string,
  value: number,
  series = "",
  extra: Partial<Point> = {},
): Point {
  return { label, value, series, ...extra };
}
export function chart(
  id: number,
  title: string,
  form: Form,
  unit: string,
  basis: string,
  points: Point[],
  time = false,
): Chart {
  return {
    id,
    title,
    form,
    unit,
    basis,
    points: points.filter(
      (p) =>
        Number.isFinite(p.value) &&
        [p.x, p.n, p.low, p.high].every((v) => v === undefined || Number.isFinite(v)),
    ),
    time,
  };
}
export function groups<T>(a: readonly T[], key: (v: T) => string) {
  const m = new Map<string, T[]>();
  for (const v of a) {
    const k = key(v);
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  }
  return [...m];
}
export const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
export function quantile(sorted: number[], q: number) {
  const pos = (sorted.length - 1) * q,
    i = Math.floor(pos),
    lo = sorted[i] ?? NaN;
  return lo + ((sorted[i + 1] ?? lo) - lo) * (pos - i);
}
export const ordered = (a: number[]) => a.filter(Number.isFinite).sort((a, b) => a - b);
export function box(k: string, values: number[]) {
  const s = ordered(values);
  return point(k, quantile(s, 0.5), "", {
    low: quantile(s, 0.25),
    high: quantile(s, 0.75),
    n: s.length,
    detail: "P95 " + quantile(s, 0.95).toFixed(2) + " · P99 " + quantile(s, 0.99).toFixed(2),
  });
}
export function tally<T>(a: T[], key: (v: T) => string, series?: (v: T) => string) {
  return groups(a, key)
    .flatMap(([k, g]) =>
      series ? groups(g, series).map(([s, l]) => point(k, l.length, s)) : [point(k, g.length)],
    )
    .sort((a, b) => b.value - a.value);
}
export function hist(values: number[], bins: number[]) {
  const ns = Array<number>(bins.length + 1).fill(0);
  for (const v of values)
    if (Number.isFinite(v) && v >= 0) {
      const ix = bins.findIndex((b) => v < b);
      const i = ix < 0 ? bins.length : ix;
      ns[i] = (ns[i] ?? 0) + 1;
    }
  return ns
    .map((n, i) => point(String(bins[i - 1] ?? 0) + (i < bins.length ? "–<" + bins[i] : "+"), n))
    .filter((p) => p.value);
}
export function bucket(at: number, r: Resolution) {
  if (!Number.isFinite(at)) return "";
  const d = new Date(at);
  if (r === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, r === "month" ? 7 : r === "hour" ? 13 : 10);
}
export function stamp(label: string) {
  return Date.parse(label.length === 13 ? label + ":00Z" : label);
}
export const byDate = (a: Point, b: Point) => a.label.localeCompare(b.label);
export function timeline<T>(
  a: T[],
  q: Query,
  date: (v: T) => number,
  measure: (v: T[]) => number = (v) => v.length,
  s = "",
) {
  return groups(a, (v) => bucket(date(v), q.resolution))
    .filter(([k]) => k)
    .map(([k, g]) => point(k, measure(g), s, { n: g.length }))
    .sort(byDate);
}
export const inRange = (t: number, q: Query) => t >= q.start && t < q.end;
export const ratio = (n: number, d: number) => (d ? (100 * n) / d : NaN);
export function wilson(k: string, v: number, n: number) {
  const z = 1.96,
    p = v / n,
    den = 1 + (z * z) / n,
    mid = (p + (z * z) / (2 * n)) / den,
    delta = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return point(k, 100 * p, "", { n, low: 100 * (mid - delta), high: 100 * (mid + delta) });
}
export function safeLabel(s: string) {
  return /(?:[a-z]+:\/\/|www\.|web:|[\\]|@|\b[^ ]+\.[a-z]{2,}\/)/i.test(s)
    ? "Redacted label"
    : s.replace(/[\r\n\t]/g, " ").slice(0, 120);
}
export function bounded(r: Report) {
  const clean = (s: string) => safeLabel(s);
  r.choices = [...new Set(r.choices.map(clean))].sort().slice(0, 300);
  // Keep the latest 100 in time order: plots draw the most recent markers.
  r.events = r.events
    .sort((a, b) => a.at - b.at)
    .slice(-100)
    .map((e) => ({ ...e, label: clean(e.label) }));
  for (const c of r.charts) {
    if (c.points.length > 1800) {
      c.basis += " · Showing 1,800 of " + c.points.length + " points.";
      c.points = c.time ? c.points.sort(byDate).slice(-1800) : c.points.slice(0, 1800);
    }
    c.points = c.points.map((p) => ({
      ...p,
      label: clean(p.label),
      series: clean(p.series ?? ""),
      detail: clean(p.detail ?? ""),
    }));
  }
  return r;
}
