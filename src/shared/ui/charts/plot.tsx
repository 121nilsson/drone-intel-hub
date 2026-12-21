import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { isDashedSeries, labels, series, short, tone, type PlotProps } from "./plot-utils";
import { Heat, RowPlot } from "./row-plot";
import { Flow, Network, Radial, Tree } from "./special-plot";
import { TimePlot } from "./time-plot";
export function Plot(props: PlotProps) {
  const c = props.chart;
  const f = c.form;
  const Comp =
    f === "flow"
      ? Flow
      : f === "graph"
        ? Network
        : f === "tree"
          ? Tree
          : f === "donut" || f === "clock"
            ? Radial
            : ["calendar", "gantt", "matrix"].includes(f)
              ? Heat
              : ["line", "area", "column", "stack", "survival", "scatter"].includes(f)
                ? TimePlot
                : RowPlot;
  // Time axes can reflow within the actual panel, including dashboard and expanded views.
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(584);
  useEffect(() => {
    if (Comp !== TimePlot || !frame.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width)
        setWidth(Math.max(280, Math.min(584, Math.floor(entry.contentRect.width))));
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [Comp]);
  const plotWidth = Comp === TimePlot ? width : 584;
  const cap =
    Comp === RowPlot ? 10 : f === "graph" ? 9 : f === "flow" ? 13 : f === "donut" ? 9 : 750;
  const raw =
    c.time && f !== "calendar"
      ? [...c.points].sort((a, b) => a.label.localeCompare(b.label)).slice(-cap)
      : c.points.slice(0, cap);
  const subset: typeof raw =
    (f === "pareto" || f === "donut") && c.points.length > cap
      ? [
          ...raw.slice(0, cap - 1),
          { label: "Other", value: c.points.slice(cap - 1).reduce((s, p) => s + p.value, 0) },
        ]
      : raw;
  const rows = series(subset).slice(0, 10),
    jobs = labels(subset).slice(0, 10);
  const points =
    f === "matrix"
      ? subset.filter((p) => rows.includes(p.series ?? ""))
      : f === "gantt"
        ? subset.filter((p) => jobs.includes(p.label))
        : subset;
  const legend = Comp === TimePlot ? series(points).filter(Boolean) : [];
  return (
    <>
      <div ref={frame} className="min-w-0">
        <svg
          viewBox={`0 0 ${plotWidth} 242`}
          className="block h-auto w-full font-mono"
          style={{ fontSize: 12, fill: "currentColor" }}
          role="img"
          aria-label={c.title + " in " + c.unit}
        >
          {points.length > 0 && <Comp {...props} plotWidth={plotWidth} chart={{ ...c, points }} />}
        </svg>
      </div>
      {legend.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {legend.slice(0, 10).map((s, i) => (
            <span className="inline-flex items-center gap-1.5" key={s}>
              <span
                className={cn(
                  "w-3.5 border-t-2",
                  isDashedSeries(s) ? "border-dashed" : "rounded-sm",
                )}
                style={{ borderColor: tone(s, i) }}
                aria-hidden
              />
              {short(s, 26)}
            </span>
          ))}
          {legend.length > 10 && "+" + (legend.length - 10)}
        </div>
      )}
      {points.length < c.points.length && (
        <p className="text-xs text-muted-foreground">
          Plot shows {points.length} of {c.points.length} values. See table for the rest.
        </p>
      )}
    </>
  );
}
