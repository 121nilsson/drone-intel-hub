import { day, stamp } from "@/entities/analytics/charts";
import {
  describe,
  labels,
  mark,
  num,
  paint,
  series,
  short,
  tone,
  type PlotProps,
} from "./plot-utils";
export function RowPlot({ chart: c, pick }: PlotProps) {
  const ps = c.points,
    form = c.form;
  let total = 0;
  const cum = ps.map((p) => (total += p.value));
  const max = Math.max(
    1,
    form === "bullet" ? 100 : 0,
    ...ps.map((p) => Math.max(p.value, p.high ?? 0, form === "pair" ? (p.x ?? 0) : 0)),
    ...(form === "waterfall" ? cum : []),
  );
  const min = form === "waterfall" ? Math.min(...cum, 0) : 0;
  const x = (v: number) => 168 + (339 * (v - min)) / (max - min);
  const h = 206 / ps.length;
  return (
    <>
      {ps.map((p, i) => {
        const y = 16 + h * (i + 0.5),
          end = form === "waterfall" ? cum[i]! : p.value,
          start = form === "waterfall" ? end - p.value : 0;
        const hue = tone(p.series || p.label, form === "race" ? i : 0);
        const color =
          form === "bullet" && p.value >= 90
            ? "var(--warning)"
            : p.value < 0
              ? "var(--destructive)"
              : hue;
        const interval = form === "box" || form === "interval" || form === "pair";
        const a = p.low ?? p.x ?? 0,
          b = p.high ?? p.value;
        return (
          <g key={i} {...mark(p, pick)}>
            <title>{describe(p)}</title>
            <text x="4" y={y + 4}>
              {short(p.label, 20)}
            </text>
            <path
              d={"M168 " + y + "H507"}
              stroke="var(--border)"
              strokeWidth={Math.min(15, h * 0.58)}
              opacity=".38"
            />
            {interval ? (
              <>
                <line
                  x1={x(a)}
                  x2={x(b)}
                  y1={y}
                  y2={y}
                  stroke={color}
                  strokeWidth={form === "box" ? 12 : 3}
                  opacity=".7"
                />
                <circle r="4" cx={x(a)} cy={y} fill={paint(2)} />
                <circle r="4" cx={x(b)} cy={y} fill={color} />
                <circle r="4" cx={x(p.value)} cy={y} fill="currentColor" />
              </>
            ) : (
              <rect
                x={Math.min(x(start), x(end))}
                width={Math.abs(x(end) - x(start))}
                y={y - Math.min(7, h * 0.29)}
                height={Math.min(14, h * 0.58)}
                fill={color}
                opacity=".87"
              />
            )}
            <text x="578" textAnchor="end" y={y + 4}>
              {num(p.value)}
            </text>
          </g>
        );
      })}
      {form === "pareto" && total > 0 && (
        <polyline
          pointerEvents="none"
          points={cum.map((v, i) => 168 + (339 * v) / total + "," + (16 + h * (i + 0.5))).join(" ")}
          fill="none"
          stroke={paint(2)}
          strokeWidth={2}
        />
      )}
    </>
  );
}
export function Heat({ chart: c, pick, cursor }: PlotProps) {
  const calendar = c.form === "calendar",
    gantt = c.form === "gantt",
    ps = c.points;
  const lo = Math.min(...ps.map((p) => p.x ?? stamp(p.label))),
    hi = Math.max(...ps.map((p) => (gantt ? p.x! + p.value * 1000 : stamp(p.label))));
  const weekday = (t: number) => (new Date(t).getUTCDay() + 6) % 7;
  const origin = calendar ? lo - weekday(lo) * day : lo;
  const rows = calendar
    ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    : gantt
      ? labels(ps)
      : series(ps);
  const cols = labels(ps).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const left = calendar ? 42 : 145;
  const weeks = Math.floor((hi - origin) / (7 * day)) + 1;
  const w = (570 - left) / (calendar ? weeks : cols.length),
    h = 194 / rows.length,
    max = Math.max(1, ...ps.map((p) => p.value));
  return (
    <>
      {rows.map((k, i) => (
        <text key={k} x={left - 7} textAnchor="end" y={20 + h * (i + 0.5) + 4}>
          {short(k, calendar ? 3 : 18)}
        </text>
      ))}
      {gantt || calendar ? (
        <>
          <text x={left} y="232">
            {new Date(lo).toISOString().slice(0, 16)}
          </text>
          <text x="570" y="232" textAnchor="end">
            {new Date(hi).toISOString().slice(0, 16)}
          </text>
        </>
      ) : (
        cols.map(
          (k, i) =>
            i % Math.ceil(cols.length / 5) === 0 && (
              <text key={k} x={left + w * (i + 0.5)} y="232" textAnchor="middle">
                {short(k.replace(/^\d{4}-/, ""), 8)}
              </text>
            ),
        )
      )}
      {ps.map((p, i) => {
        const time = stamp(p.label),
          row = calendar ? weekday(time) : rows.indexOf(gantt ? p.label : (p.series ?? ""));
        const col = calendar ? Math.floor((time - origin) / (7 * day)) : cols.indexOf(p.label);
        const scale = (570 - left) / Math.max(1, hi - lo);
        const width = gantt ? Math.max(2, p.value * 1000 * scale) : Math.max(0.5, w - 2);
        const x = gantt ? left + (p.x! - lo) * scale : left + col * w;
        const status = c.id === 75 ? p.detail : c.id === 78 || gantt ? p.series : undefined;
        const color = status
          ? tone(status, 0)
          : p.value < 0
            ? "var(--destructive)"
            : p.value === 0
              ? "var(--muted-foreground)"
              : paint(0);
        return (
          <g key={i} {...mark(p, pick)}>
            <title>{describe(p)}</title>
            <rect
              x={x}
              y={20 + row * h}
              width={width}
              height={Math.max(2, h - 2)}
              fill={color}
              opacity={
                status || cursor === p.label ? 1 : 0.14 + 0.86 * Math.sqrt(Math.abs(p.value) / max)
              }
            />
            {!calendar && !gantt && width > 38 && h > 17 && (
              <text
                x={x + width / 2}
                y={23 + (row + 0.5) * h}
                textAnchor="middle"
                fill={status || p.value / max > 0.53 ? "var(--background)" : "currentColor"}
              >
                {num(p.value)}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
}
