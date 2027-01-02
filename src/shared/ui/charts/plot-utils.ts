import type { Chart, Point } from "@/entities/analytics/charts";
export const short = (s: string, n = 16) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/**
 * A date label on a time axis: "12-12" for a day, "12-12 06:00" for an hour, the year dropped
 * because the range above the charts names it. Anything else is shortened as before.
 */
export const dateTick = (k: string) => {
  const m = /^\d{4}-(\d\d-\d\d)(?:[T ](\d\d)(?::(\d\d))?)?/.exec(k);
  if (!m) return short(k, 10);
  // An hourly bucket is "2026-12-12T06", with no minutes.
  const minutes = m[3] ?? "00";
  return m[2] && !(m[2] === "00" && minutes === "00") ? `${m[1]} ${m[2]}:${minutes}` : m[1]!;
};
/** A moment as "2026-11-23", or "2026-11-23 06:00" when it is not midnight UTC. */
export const instant = (ms: number) => {
  const iso = new Date(ms).toISOString();
  return iso.slice(11, 16) === "00:00"
    ? iso.slice(0, 10)
    : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
};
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
    : /^(pending|alert|uncertain|unverified|limit .*)$/i.test(s)
      ? "var(--warning)"
      : /^(ok|verified|success|processed)$/i.test(s)
        ? "var(--success)"
        : paint(i);
export const isDashedSeries = (name: string) =>
  name.includes("Previous") || name === "Projection" || name.startsWith("Limit");
export const describe = (p: Point, unit = "") =>
  [
    p.label,
    p.series,
    p.x === undefined
      ? ""
      : p.x > 1e11 && p.x < 9e12
        ? new Date(p.x).toISOString()
        : "x " + num(p.x),
    [num(p.value), unit].filter(Boolean).join(" "),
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
  /** A time axis goes at least this far, so that an event after the last value is inside it. */
  until?: number | undefined;
}
export const mark = (p: Point, pick: PlotProps["pick"]) => ({
  onClick: () => pick(p),
  onMouseEnter: () => pick(p),
  style: { cursor: "pointer" },
});
export const labels = (ps: Point[]) => [...new Set(ps.map((p) => p.label))];
export const series = (ps: Point[]) => [...new Set(ps.map((p) => p.series ?? ""))];
