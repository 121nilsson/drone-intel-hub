import { type Chart, type Point } from "@/entities/analytics/charts";
import {
  alignSeries,
  type Comparison,
  anomalies,
  forecast,
  smooth,
} from "@/entities/analytics/statistics";
import { Maximize2, Minimize2, Pin, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Btn } from "../primitives";
import { exportChart } from "./export";
import { Plot } from "./plot";
import { describe, labels, num, series, type PlotProps } from "./plot-utils";
const paths = [
  "/operations",
  "/dispatches",
  "/sources",
  "/catalog",
  "/autonomy",
  "/ledger",
  "/ai-performance",
  "/operations",
  "/intake",
  "/evaluation",
  "/operations",
];
function destination(id: number, p?: Point) {
  if (id === 59 && p?.series) return "/intake?standing=" + encodeURIComponent(p.series);
  if (id === 34 && p) return "/ledger?kind=" + encodeURIComponent(p.label);
  if (id === 38 && p?.series) return "/ledger?kind=" + encodeURIComponent(p.series);
  if (id === 1 && p) return "/dispatches?day=" + encodeURIComponent(p.label);
  if (
    id === 57 &&
    p &&
    ["processed", "irrelevant", "duplicate", "failed", "pending"].includes(p.series ?? "")
  )
    return "/dispatches?status=" + p.series;
  if (id === 1 || id === 2 || id === 8) return "/dispatches";
  return paths[Math.ceil(id / 8)];
}
export function ChartPanel({
  chart: c,
  pin,
  pinned,
  cursor,
  select,
  events,
  previous,
  compare,
}: {
  chart: Chart;
  pin?: () => void;
  pinned?: boolean;
  cursor?: string;
  select?: (key: string) => void;
  events?: PlotProps["events"];
  previous?: Chart | undefined;
  compare?: Comparison;
}) {
  const [expand, setExpand] = useState(false),
    [tools, setTools] = useState(false),
    [table, setTable] = useState(false);
  const [log, setLog] = useState(false),
    [avg, setAvg] = useState(c.id === 2),
    [trend, setTrend] = useState(false),
    [project, setProject] = useState(false);
  const [notice, setNotice] = useState(""),
    [focus, setFocus] = useState<Point>(),
    [page, setPage] = useState(0),
    [chosen, setChosen] = useState("");
  const [frame, setFrame] = useState(-1),
    [play, setPlay] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const names = series(c.points),
    race = c.form === "race";
  const frames = labels(c.points).sort();
  const filtered = chosen ? c.points.filter((p) => p.series === chosen) : c.points;
  const base = race
    ? filtered
        .filter((p) => p.label === frames[frame < 0 ? frames.length - 1 : frame])
        .sort((a, b) => (a.value - b.value) * (c.basis.startsWith("Success") ? -1 : 1))
        .map((p) => ({ ...p, label: p.series! }))
    : filtered;
  const can = c.time && ["column", "line"].includes(c.form) && series(base).length === 1;
  const sorted = can ? [...base].sort((a, b) => a.label.localeCompare(b.label)) : [];
  const outliers = can ? anomalies(sorted) : [];
  const extra = [
    ...(can && avg ? smooth(sorted) : []),
    ...(can && trend ? smooth(sorted, true) : []),
    ...(can && project ? forecast(sorted, 7, c.unit === "%" ? 100 : Infinity) : []),
  ];
  const overlay =
    can && previous?.time && compare && sorted.length
      ? alignSeries(
          sorted,
          previous.points.filter((p) => !chosen || p.series === chosen),
          compare,
        )
      : [];
  const plot: Chart = {
    ...c,
    time: c.time && !race,
    form: extra.length || overlay.length ? "line" : c.form,
    points: [...base, ...extra, ...overlay],
  };
  const selected =
    cursor && c.time && focus?.label !== cursor ? base.find((p) => p.label === cursor) : focus;
  const pick = (p: Point) => {
    setFocus(p);
    if (c.time) select?.(p.label);
  };
  useEffect(() => {
    if (!play) return;
    const timer = setInterval(() => setFrame((v) => (v + 1) % Math.max(1, frames.length)), 900);
    return () => clearInterval(timer);
  }, [play, frames.length]);
  useEffect(() => {
    if (!expand) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpand(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expand]);
  const rows = c.points.slice(page * 40, page * 40 + 40);
  return (
    <section
      className={
        expand
          ? "fixed inset-0 z-[90] overflow-auto bg-background p-4 md:p-12"
          : "min-w-0 border border-border bg-card/70 p-4"
      }
    >
      <header className="flex flex-wrap items-center justify-between gap-1">
        <div>
          <h2 className="text-sm font-semibold">{c.title}</h2>
          <div className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
            {c.unit}
          </div>
        </div>
        <div className="flex gap-1">
          {pin && (
            <Btn
              variant="quiet"
              aria-label="Pin to dashboard"
              aria-pressed={pinned ?? false}
              onClick={pin}
            >
              <Pin className={pinned ? "size-4 text-primary" : "size-4"} />
            </Btn>
          )}
          <Btn
            variant="quiet"
            aria-label="Chart tools"
            aria-expanded={tools}
            onClick={() => setTools(!tools)}
          >
            <SlidersHorizontal className="size-4" />
          </Btn>
          <Btn
            variant="quiet"
            aria-label={expand ? "Collapse" : "Expand"}
            onClick={() => setExpand(!expand)}
          >
            {expand ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Btn>
        </div>
      </header>
      {tools && (
        <div className="my-2 flex flex-wrap items-center gap-3 border-y border-border py-2 text-xs">
          {names.length > 1 && (
            <select
              aria-label="Series"
              className="max-w-full bg-background"
              value={chosen}
              onChange={(e) => {
                setChosen(e.target.value);
                setFocus(undefined);
              }}
            >
              <option value="">All series</option>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          )}
          {can && (
            <>
              <label>
                <input type="checkbox" checked={avg} onChange={() => setAvg(!avg)} /> Moving mean
              </label>
              <label>
                <input type="checkbox" checked={trend} onChange={() => setTrend(!trend)} /> Trend
              </label>
              {sorted.length >= 5 && (
                <label>
                  <input type="checkbox" checked={project} onChange={() => setProject(!project)} />{" "}
                  Forecast
                </label>
              )}
            </>
          )}
          {["line", "column", "scatter"].includes(c.form) && (
            <label>
              <input type="checkbox" checked={log} onChange={() => setLog(!log)} /> Log (1+y)
            </label>
          )}
          {["csv", "svg", "png"].map((k) => (
            <button
              key={k}
              className="font-mono uppercase text-primary"
              onClick={() => {
                setNotice("");
                void exportChart(c, ref.current!, k).catch(() => setNotice("Export failed"));
              }}
            >
              {k}
            </button>
          ))}
          <span>{notice}</span>
        </div>
      )}
      {race && frames.length > 0 && (
        <div className="flex items-center gap-3 text-xs">
          <button className="text-primary" onClick={() => setPlay(!play)}>
            {play ? "Pause" : "Play"}
          </button>
          <input
            aria-label="Ranking date"
            type="range"
            min="0"
            max={frames.length - 1}
            value={frame < 0 ? frames.length - 1 : frame}
            onChange={(e) => setFrame(Number(e.target.value))}
          />
          {frames[frame < 0 ? frames.length - 1 : frame]}
        </div>
      )}
      <div className="mx-auto max-w-6xl" ref={ref} onMouseLeave={() => select?.("")}>
        {plot.points.length ? (
          <Plot chart={plot} pick={pick} log={log} cursor={cursor} events={events} />
        ) : (
          <div className="my-3 flex min-h-28 items-center justify-center bg-secondary/30 p-5 text-center text-xs text-muted-foreground">
            {c.id === 72
              ? "Waiting for paired pipeline versions"
              : c.id === 32
                ? "Needs two samples with a change"
                : c.id === 70
                  ? "Waiting for scored identity probes"
                  : "No matching observations"}
          </div>
        )}
      </div>
      {previous?.points.length && c.time && !overlay.length && !race ? (
        <div className="mt-2 border-t border-border pt-2">
          <p className="text-xs text-muted-foreground">Comparison period · independent scale</p>
          <Plot chart={previous} pick={pick} />
        </div>
      ) : null}
      <div className="mt-2 min-h-5 break-words font-mono text-xs text-primary">
        {selected
          ? describe(selected)
          : can && sorted.length
            ? "Latest · " + describe(sorted.at(-1)!)
            : ""}
      </div>
      {outliers.length > 0 && (
        <details className="my-1 text-xs text-warning">
          <summary>{outliers.length} unusual observations · robust z &gt; 3.5</summary>
          {outliers.map((p) => (
            <button className="mr-3" key={p.label} onClick={() => pick(p)}>
              {p.label}
            </button>
          ))}
        </details>
      )}
      {!!overlay.length && (
        <p className="text-xs">
          Comparison aligned by period start. Select a point for its original date.
        </p>
      )}
      {project && can && (
        <p className="text-xs">Median daily change with empirical 10–90% rate range.</p>
      )}
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
        {c.basis}
      </p>
      <footer className="mt-3 flex justify-between border-t border-border pt-2 text-xs text-primary">
        <button onClick={() => setTable(!table)} aria-expanded={table}>
          {table ? "Hide data" : "View data"} · {c.points.length}
        </button>
        <a href={destination(c.id, selected)}>Open details ↗</a>
      </footer>
      {table && (
        <div className="mt-2 max-h-80 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                {["Label", "Series", "Value", "Details"].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr className="border-t border-border" key={i}>
                  <td>
                    <button className="py-2 text-primary" onClick={() => pick(p)}>
                      {p.label}
                    </button>
                  </td>
                  <td>{p.series}</td>
                  <td>{num(p.value)}</td>
                  <td>{describe({ ...p, label: "", series: "" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {page > 0 && (
            <Btn variant="quiet" onClick={() => setPage(page - 1)}>
              Back
            </Btn>
          )}
          {page * 40 + 40 < c.points.length && (
            <Btn variant="quiet" onClick={() => setPage(page + 1)}>
              Next
            </Btn>
          )}
        </div>
      )}
    </section>
  );
}
