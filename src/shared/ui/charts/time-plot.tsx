import { groups, stamp, sum, type Point } from "@/entities/analytics/charts";
import {
  axisNum,
  describe,
  isDashedSeries,
  dateTick,
  labels,
  mark,
  num,
  series,
  short,
  tone,
  type PlotProps,
} from "./plot-utils";
export function TimePlot({
  chart: c,
  pick,
  log,
  cursor,
  events,
  until,
  plotWidth,
}: PlotProps & { plotWidth: number }) {
  const ps = c.points,
    scatter = c.form === "scatter",
    survival = c.form === "survival",
    bars = c.form === "column" || c.form === "stack",
    area = c.form === "area",
    stack = area || c.form === "stack",
    axis = labels(ps);
  const sets = series(ps);
  const index = new Map(axis.map((v, i) => [v, i]));
  const tx = (v: number) => (log ? Math.log10(1 + Math.max(0, v)) : v);
  const xVal = (p: Point) =>
    scatter || survival ? p.x! : c.time && !bars ? stamp(p.label) : index.get(p.label)!;
  const xs = ps.map(xVal),
    xmin = scatter || survival ? 0 : Math.min(...xs),
    xmax = Math.max(...xs, ...(until !== undefined && c.time && !bars ? [until] : []));
  const span = plotWidth - 74;
  const x = (v: number) =>
    54 +
    span * (xmax === xmin ? 0.5 : (v - xmin + (bars ? 0.5 : 0)) / (xmax - xmin + (bars ? 1 : 0)));
  const offset = new Map<string, number>();
  const max = Math.max(
    1,
    ...ps.map((p) => p.high ?? p.value),
    ...(stack ? groups(ps, (p) => p.label).map(([, g]) => sum(g.map((p) => p.value))) : []),
  );
  const y = (v: number) => 204 - (184 * tx(v)) / tx(max);
  const maxN = Math.max(1, ...ps.map((p) => p.n ?? 0));
  const width = Math.min(46, (span * 0.76) / axis.length);
  const by = groups(ps, (p) => p.series ?? "");
  const active = ps.find((p) => p.label === cursor);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const tickCount = plotWidth < 430 ? 3 : 5;
  const candidates =
    scatter || survival
      ? ticks.map((t) => ({ x: x(xmax * t), s: axisNum(xmax * t) }))
      : axis
          .filter((_, i) => i % Math.max(1, Math.ceil(axis.length / tickCount)) === 0)
          .map((k) => ({ x: x(c.time && !bars ? stamp(k) : index.get(k)!), s: dateTick(k) }));
  // Hourly labels are wider than dates. Reserve eight units per monospace glyph and
  // keep labels within the plot even when observations are unevenly spaced.
  const labelsToDraw: typeof candidates = [];
  let nextLeft = 4;
  for (const tick of candidates) {
    const half = tick.s.length * 4;
    const center = Math.max(half + 4, Math.min(tick.x, plotWidth - half - 4));
    if (center - half < nextLeft) continue;
    labelsToDraw.push({ x: center, s: tick.s });
    nextLeft = center + half + 8;
  }
  return (
    <>
      {ticks.map((t) => {
        const v = log ? 10 ** (t * tx(max)) - 1 : t * max;
        return (
          <g key={t}>
            <path
              stroke="var(--border)"
              strokeDasharray="3 4"
              d={"M54 " + y(v) + "H" + (plotWidth - 16)}
            />
            <text x="48" y={y(v) + 4} textAnchor="end" fill="var(--muted-foreground)">
              {axisNum(v)}
            </text>
          </g>
        );
      })}
      {labelsToDraw.map((v, i) => (
        <text key={i} x={v.x} y={226} textAnchor="middle" fill="var(--muted-foreground)">
          {v.s}
        </text>
      ))}
      {c.id === 70 && (
        <path
          d={"M54 204 L" + x(Math.min(max, xmax)) + " " + y(Math.min(max, xmax))}
          stroke="currentColor"
          strokeDasharray="4 4"
        />
      )}
      {by.map(([key, rows], i) => {
        const col = tone(key, i);
        const points = rows
          .map((p) => {
            const base = stack ? (offset.get(p.label) ?? 0) : 0;
            offset.set(p.label, base + p.value);
            return { p, b: y(base), x: x(xVal(p)), y: y(base + p.value) };
          })
          .sort((a, b) => a.x - b.x);
        const path = points
          .map((v, j) =>
            j === 0
              ? "M" + v.x + " " + v.y
              : survival || c.id === 76
                ? "H" + v.x + "V" + v.y
                : "L" + v.x + " " + v.y,
          )
          .join(" ");
        const band = points.filter((v) => v.p.high !== undefined);
        return (
          <g key={key}>
            {area && (
              <path
                d={
                  path +
                  [...points]
                    .reverse()
                    .map((v) => "L" + v.x + " " + v.b)
                    .join(" ") +
                  "Z"
                }
                fill={col}
                opacity=".68"
              />
            )}
            {band.length > 1 && (
              <polygon
                points={[
                  ...band.map((v) => v.x + "," + y(v.p.high!)),
                  ...band.reverse().map((v) => v.x + "," + y(v.p.low!)),
                ].join(" ")}
                fill={col}
                opacity=".14"
              />
            )}
            {band.length === 1 && (
              <path
                stroke={col}
                strokeWidth={2}
                opacity=".35"
                d={"M" + band[0]!.x + " " + y(band[0]!.p.low!) + "V" + y(band[0]!.p.high!)}
              />
            )}
            {!bars && !scatter && (
              <path
                fill="none"
                stroke={col}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                d={path}
                strokeDasharray={isDashedSeries(key) ? "5 4" : undefined}
              />
            )}
            {points.map(({ p, x: cx, y: cy, b }, j) => (
              <g key={j} {...mark(p, pick)}>
                <title>{describe(p)}</title>
                {bars ? (
                  <rect
                    x={cx - width / 2}
                    y={cy}
                    width={width}
                    height={Math.max(0, b - cy)}
                    fill={col}
                    opacity={cursor === p.label ? 1 : 0.8}
                  />
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={
                      scatter
                        ? Math.min(16, 3 + 12 * Math.sqrt((p.n ?? 0) / maxN))
                        : cursor === p.label
                          ? 5
                          : points.length > 70
                            ? 1.6
                            : 3
                    }
                    fill={col}
                    opacity={scatter ? 0.63 : 1}
                  />
                )}
                {!scatter && <circle cx={cx} cy={cy} r={7} fill="transparent" />}
              </g>
            ))}
          </g>
        );
      })}
      {!bars &&
        c.time &&
        events
          ?.filter((e) => e.at >= xmin && e.at <= xmax)
          .slice(-12)
          .map((e, i) => (
            <g key={i}>
              <title>{e.label}</title>
              <path
                stroke="var(--warning)"
                opacity=".7"
                strokeDasharray="3 4"
                d={"M" + x(e.at) + " 14V204"}
              />
              <circle cx={x(e.at)} cy={14} r={3} fill="var(--warning)" />
            </g>
          ))}
      {active && !scatter && (
        <path
          pointerEvents="none"
          d={"M" + x(xVal(active)) + " 12V204"}
          stroke="currentColor"
          opacity=".55"
        />
      )}
    </>
  );
}
