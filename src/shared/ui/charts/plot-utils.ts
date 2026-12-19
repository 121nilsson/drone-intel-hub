import type { Chart, Point } from "@/entities/analytics/charts";
export const short = (s: string, n = 16) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
export const num = (v: number) =>
  v.toLocaleString("en-US", {
    maximumFractionDigits: 2,
    ...(Math.abs(v) >= 10000 ? { notation: "compact" } : {}),
  });
/** An axis tick: short enough for the 48px gutter ("2.7K", not "2,709.75"). */
export const axisNum = (v: number) =>
  v.toLocaleString("en-US", {
    maximumFractionDigits: Math.abs(v) >= 1000 ? 1 : Math.abs(v) >= 10 ? 0 : 2,
    ...(Math.abs(v) >= 1000 ? { notation: "compact" } : {}),
  });
export const paint = (i: number) =>
  i < 5 ? "var(--chart-" + (i + 1) + ")" : "hsl(" + ((i * 137) % 360) + " 64% 59%)";
export const tone = (s: string, i: number) =>
  /^(failed|interrupted|rejected|timeout|wrong)$/i.test(s)
    ? "var(--destructive)"
    : /^(pending|alert|uncertain|unverified)$/i.test(s)
      ? "var(--warning)"
      : /^(ok|verified|success|processed)$/i.test(s)
        ? "var(--success)"
        : paint(i);
export const isDashedSeries = (name: string) => name.includes("Previous") || name === "Projection";
export const describe = (p: Point) =>
  [
    p.label,
    p.series,
    p.x === undefined
      ? ""
      : p.x > 1e11 && p.x < 9e12
        ? new Date(p.x).toISOString()
        : "x " + num(p.x),
    num(p.value),
    p.n !== undefined ? "n " + num(p.n) : "",
    p.low !== undefined && p.high !== undefined ? num(p.low) + "–" + num(p.high) : "",
    p.detail,
  ]
    .filter(Boolean)
    .join(" · ");
export interface PlotProps {
  chart: Chart;
  pick: (p: Point) => void;
  cursor?: string | undefined;
  log?: boolean | undefined;
  events?: { at: number; label: string }[] | undefined;
}
export const mark = (p: Point, pick: PlotProps["pick"]) => ({
  onClick: () => pick(p),
  onMouseEnter: () => pick(p),
  style: { cursor: "pointer" },
});
export const labels = (ps: Point[]) => [...new Set(ps.map((p) => p.label))];
export const series = (ps: Point[]) => [...new Set(ps.map((p) => p.series ?? ""))];
