import { type Chart, type Point } from "@/entities/analytics/charts";
import {
  alignSeries,
  type Comparison,
  anomalies,
  forecast,
  smooth,
} from "@/entities/analytics/statistics";
import { Maximize2, Minimize2, Pin, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "../button-class";
import { DisclosureRow } from "../disclosure-row";
import { Select } from "../fields";
import { Btn, Panel } from "../primitives";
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
  controls,
}: {
  chart: Chart;
  /** Inputs that change what the chart shows (the correlation explorer's series), above the plot. */
  controls?: ReactNode;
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
    [play, setPlay] = useState(false),
    [outliersOpen, setOutliersOpen] = useState(false);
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
    <Panel
      title={
        <>
          {c.title}
          <span className="block text-xs font-normal text-muted-foreground">{c.unit}</span>
        </>
      }
      right={
        <div className="flex items-center gap-1">
          {pin && (
            <Btn
              variant="quiet"
              size="icon"
              aria-label="Pin to dashboard"
              aria-pressed={pinned ?? false}
              className="aria-pressed:bg-selected aria-pressed:text-primary"
              onClick={pin}
            >
              <Pin className="size-4" aria-hidden />
            </Btn>
          )}
          <Btn
            variant="quiet"
            size="icon"
            aria-label="Chart tools"
            aria-expanded={tools}
            className="aria-expanded:bg-selected aria-expanded:text-primary"
            onClick={() => setTools(!tools)}
          >
            <SlidersHorizontal className="size-4" aria-hidden />
          </Btn>
          <Btn
            variant="quiet"
            size="icon"
            aria-label={expand ? "Collapse" : "Expand"}
            onClick={() => setExpand(!expand)}
          >
            {expand ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Btn>
        </div>
      }
      className={
        expand
          ? "fixed inset-0 z-[90] overflow-auto rounded-none border-0 bg-background md:p-8"
          : undefined
      }
      contentClassName="p-0"
    >
      {tools && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-muted px-(--panel-pad) py-2 text-xs [&_input]:size-4 [&_input]:accent-primary [&_label]:inline-flex [&_label]:items-center [&_label]:gap-1.5">
          {names.length > 1 && (
            <Select
              aria-label="Series"
              size="sm"
              className="max-w-full"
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
            </Select>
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
            <Btn
              key={k}
              size="sm"
              variant="ghost"
              className="font-mono text-primary"
              onClick={() => {
                setNotice("");
                void exportChart(c, ref.current!, k).catch(() => setNotice("Export failed"));
              }}
            >
              {k}
            </Btn>
          ))}
          <span role="status" className="text-warning empty:hidden">
            {notice}
          </span>
        </div>
      )}
      <div className="p-(--panel-pad)">
        {controls && <div className="mb-3">{controls}</div>}
        {race && frames.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <Btn variant="ghost" size="sm" onClick={() => setPlay(!play)}>
              {play ? "Pause" : "Play"}
            </Btn>
            <input
              aria-label="Ranking date"
              className="min-w-0 accent-primary"
              type="range"
              min="0"
              max={frames.length - 1}
              value={frame < 0 ? frames.length - 1 : frame}
              onChange={(e) => setFrame(Number(e.target.value))}
            />
            <span className="font-mono text-muted-foreground">
              {frames[frame < 0 ? frames.length - 1 : frame]}
            </span>
          </div>
        )}
        <div className="mx-auto max-w-6xl" ref={ref} onMouseLeave={() => select?.("")}>
          {plot.points.length ? (
            <Plot chart={plot} pick={pick} log={log} cursor={cursor} events={events} />
          ) : (
            <div className="flex min-h-28 items-center justify-center rounded-md border border-dashed border-border bg-muted p-5 text-center text-sm text-muted-foreground">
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
        {plot.points.length > 0 && (
          <div className="mt-2 min-h-5 break-words font-mono text-xs font-medium text-primary">
            {selected
              ? describe(selected)
              : can && sorted.length
                ? "Latest · " + describe(sorted.at(-1)!)
                : ""}
          </div>
        )}
        {outliers.length > 0 && (
          <DisclosureRow
            as="div"
            size="sm"
            className="my-1"
            title={<span className="text-warning">Unusual observations</span>}
            count={outliers.length}
            meta="robust z > 3.5"
            open={outliersOpen}
            onToggle={() => setOutliersOpen((o) => !o)}
          >
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-warning">
              {outliers.map((p) => (
                <button type="button" key={p.label} onClick={() => pick(p)}>
                  {p.label}
                </button>
              ))}
            </div>
          </DisclosureRow>
        )}
        {!!overlay.length && (
          <p className="text-xs">
            Comparison aligned by period start. Select a point for its original date.
          </p>
        )}
        {project && can && (
          <p className="text-xs">Median daily change with empirical 10–90% rate range.</p>
        )}
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{c.basis}</p>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-(--panel-pad) py-3">
        <Btn variant="link" size="sm" onClick={() => setTable(!table)} aria-expanded={table}>
          {table ? "Hide data" : "View data"} · {c.points.length}
        </Btn>
        <a
          className={buttonClass({ variant: "link", size: "sm" })}
          href={destination(c.id, selected)}
        >
          Open details ↗
        </a>
      </footer>
      {table && (
        <div className="max-h-80 overflow-auto border-t border-border px-(--panel-pad) py-2">
          {/* A word breaks only when it is wider than its column: the panel's own rule breaks anywhere. */}
          <table className="w-full text-left text-xs tabular-nums [overflow-wrap:break-word]">
            <thead>
              <tr>
                {["Label", "Series", "Value", "Details"].map((k) => (
                  <th
                    key={k}
                    scope="col"
                    className="px-2 py-1 text-xs font-medium text-muted-foreground first:pl-0 last:pr-0"
                  >
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr className="h-(--row-height) border-t border-border hover:bg-muted" key={i}>
                  <td className="pr-2">
                    <Btn
                      variant="link"
                      size="sm"
                      className="[overflow-wrap:break-word]"
                      onClick={() => pick(p)}
                    >
                      {p.label}
                    </Btn>
                  </td>
                  <td className="px-2">{p.series}</td>
                  <td className="px-2 font-mono whitespace-nowrap">{num(p.value)}</td>
                  <td className="pl-2">{describe({ ...p, label: "", series: "" })}</td>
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
    </Panel>
  );
}
