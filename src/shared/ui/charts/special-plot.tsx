import { sum, type Point } from "@/entities/analytics/charts";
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
export function Radial({ chart: c, pick }: PlotProps) {
  const ps = c.points,
    clock = c.form === "clock",
    total = sum(ps.map((p) => p.value)),
    max = Math.max(...ps.map((p) => p.value), 1);
  let pos = 0;
  const cx = clock ? 290 : 162;
  return (
    <>
      <text x={cx} y="120" textAnchor="middle" fontSize="24">
        {num(total)}
      </text>
      <text x={cx} y="139" textAnchor="middle">
        {c.unit}
      </text>
      {clock &&
        [0, 6, 12, 18].map((h) => (
          <text
            key={h}
            x={cx + 130 * Math.sin((h * Math.PI) / 12)}
            y={124 - 111 * Math.cos((h * Math.PI) / 12)}
            textAnchor="middle"
          >
            {h + ":00"}
          </text>
        ))}
      {ps.map((p, i) => {
        const start = clock ? Number(p.label) / 24 : pos;
        const length = clock ? 1 / 24 : p.value / (total || 1);
        pos += length;
        const width = clock ? 10 + (p.value / max) * 38 : 34,
          r = clock ? 50 + width / 2 : 81,
          col = clock ? paint(0) : tone(p.label, i);
        return (
          <g key={i} {...mark(p, pick)}>
            <title>{describe(p)}</title>
            <circle
              cx={cx}
              cy="120"
              r={r}
              fill="none"
              stroke={col}
              strokeWidth={width}
              pathLength="1"
              strokeDasharray={Math.max(0, length - 0.003) + " 1"}
              transform={"rotate(" + (start * 360 - 90) + " " + cx + " 120)"}
            />
            {!clock && (
              <text x="310" y={38 + i * 22} fill={col}>
                {short(p.label, 24) + " · " + num(p.value)}
              </text>
            )}
          </g>
        );
      })}
    </>
  );
}
export function Tree({ chart: c, pick }: PlotProps) {
  function split(list: Point[], x: number, y: number, w: number, h: number): React.ReactNode {
    const total = sum(list.map((p) => p.value)),
      p = list[0];
    if (!p || !total) return null;
    if (list.length === 1)
      return (
        <g {...mark(p, pick)}>
          <title>{describe(p)}</title>
          <rect
            x={x}
            y={y}
            width={Math.max(w - 2, 0)}
            height={Math.max(h - 2, 0)}
            fill={paint(c.points.indexOf(p))}
            opacity=".35"
          />
          {w > 40 && h > 36 && (
            <text x={x + 8} y={y + 16}>
              {short(p.label, Math.floor(w / 8) - 1)}
              <tspan x={x + 8} dy={15}>
                {num(p.value)}
              </tspan>
            </text>
          )}
        </g>
      );
    let i = 1,
      n = p.value;
    while (n < total / 2 && i < list.length - 1) n += list[i++]!.value;
    const a = w > h ? (w * n) / total : w,
      b = w > h ? h : (h * n) / total;
    return (
      <>
        {split(list.slice(0, i), x, y, a, b)}
        {split(
          list.slice(i),
          w > h ? x + a : x,
          w > h ? y : y + b,
          w > h ? w - a : w,
          w > h ? h : h - b,
        )}
      </>
    );
  }
  return split(
    c.points.filter((p) => p.value > 0),
    4,
    4,
    570,
    230,
  );
}
export function Network({ chart: c, pick }: PlotProps) {
  const ps = c.points,
    keys = [...new Set([...labels(ps), ...series(ps)])];
  const xy = (k: string) => {
    const a = (keys.indexOf(k) * Math.PI * 2) / keys.length;
    return { x: 284 + 187 * Math.cos(a), y: 118 + 87 * Math.sin(a) };
  };
  return (
    <>
      {ps.map((p, i) => {
        const a = xy(p.label),
          b = xy(p.series!),
          angle = Math.atan2(b.y - a.y, b.x - a.x);
        return (
          <g key={i} {...mark(p, pick)}>
            <title>{describe(p)}</title>
            <line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={paint(i)}
              strokeWidth={1 + p.value / 20}
              opacity=".7"
            />
            <path
              d="M-16 -5L-6 0L-16 5Z"
              fill="currentColor"
              transform={
                "translate(" + b.x + " " + b.y + ") rotate(" + (angle * 180) / Math.PI + ")"
              }
            />
          </g>
        );
      })}
      {keys.map((k) => {
        const { x, y } = xy(k);
        return (
          <g key={k}>
            <circle cx={x} cy={y} r={5} fill={paint(0)} />
            <text x={x} y={y - 10} textAnchor="middle">
              {short(k, 19)}
            </text>
          </g>
        );
      })}
    </>
  );
}
export function Flow({ chart: c, pick }: PlotProps) {
  const ps = c.points;
  // A send may lead to another send. Give each ordinal its own column, even
  // when the first observed send in the window is a retry.
  const stage = (label: string) =>
    c.id === 44
      ? Number(/^(\d+) /.exec(label)?.[1] ?? 0)
      : c.id === 57 && label === "processed"
        ? 1
        : 0;
  const final = Math.max(0, ...ps.flatMap((p) => [stage(p.label), stage(p.series!)])) + 1;
  const input = (p: Point) => stage(p.label);
  const output = (p: Point) => stage(p.series!) || final;
  const sets = Array.from({ length: final + 1 }, (_, i) => [
    ...new Set(
      ps.flatMap((p) => [
        ...(input(p) === i ? [p.label] : []),
        ...(output(p) === i ? [p.series!] : []),
      ]),
    ),
  ]);
  const x = (i: number) => 10 + (i * 550) / final;
  const nodes = sets.map((keys, i) =>
    keys.map((k) => ({
      key: k,
      n: Math.max(
        sum(ps.filter((p) => input(p) === i && p.label === k).map((p) => p.value)),
        sum(ps.filter((p) => output(p) === i && p.series === k).map((p) => p.value)),
      ),
      y: 0,
      used: 0,
      received: 0,
    })),
  );
  const scale = Math.min(
    ...nodes.map((g) => (225 - g.length * 9) / Math.max(1, sum(g.map((n) => n.n)))),
  );
  for (const g of nodes) {
    let y = (240 - sum(g.map((v) => v.n * scale + 9))) / 2;
    for (const n of g) {
      n.y = y;
      y += n.n * scale + 9;
    }
  }
  return (
    <>
      {ps.map((p, i) => {
        const a = input(p),
          b = output(p),
          from = nodes[a]!.find((n) => n.key === p.label)!,
          to = nodes[b]!.find((n) => n.key === p.series)!;
        const w = Math.max(0.6, p.value * scale),
          y = from.y + from.used + w / 2,
          z = to.y + to.received + w / 2,
          mid = (x(a) + x(b)) / 2;
        from.used += p.value * scale;
        to.received += p.value * scale;
        return (
          <path
            key={i}
            {...mark(p, pick)}
            d={
              "M" +
              x(a) +
              " " +
              y +
              "C" +
              mid +
              " " +
              y +
              " " +
              mid +
              " " +
              z +
              " " +
              x(b) +
              " " +
              z
            }
            fill="none"
            stroke={paint(i)}
            strokeWidth={w}
            opacity=".44"
          >
            <title>{describe(p)}</title>
          </path>
        );
      })}
      {nodes.map((g, i) =>
        g.map((v) => (
          <g key={i + v.key}>
            <rect
              x={x(i) - 3}
              y={v.y}
              width="6"
              height={Math.max(1, v.n * scale)}
              fill={paint(i)}
            />
            <text
              stroke="var(--card)"
              strokeWidth="3"
              paintOrder="stroke"
              x={x(i) + (i === 0 ? 8 : -8)}
              y={v.y + (v.n * scale) / 2 + 4}
              textAnchor={i === 0 ? "start" : "end"}
            >
              {short(v.key, 18) + " " + num(v.n)}
            </text>
          </g>
        )),
      )}
    </>
  );
}
