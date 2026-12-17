import { day } from "@/entities/analytics/charts";
import { lazy, Suspense, useState } from "react";
import { useReport } from "./use-report";
const ChartPanel = lazy(() => import("./chart-panel").then((m) => ({ default: m.ChartPanel })));
export function ContextChart({ id, label }: { id: number; label: string }) {
  const [end, set] = useState(0);
  const r = useReport(
    end
      ? {
          section: Math.ceil(id / 8),
          start: end - 30 * day,
          end,
          resolution: "day",
          metric: "",
          filter: "",
        }
      : null,
  );
  const c = r.data?.charts.find((v) => v.id === id);
  return (
    <details
      onToggle={(e) => set(e.currentTarget.open ? Date.now() : 0)}
      className="min-w-0 border border-border p-3 text-xs"
    >
      <summary className="cursor-pointer font-mono text-primary">
        Analytics · {label} · 30 days
      </summary>
      {end > 0 && (
        <div className="mt-3">
          {c &&
            r.data?.notices.map((n) => (
              <p className="text-warning" key={n}>
                {n}
              </p>
            ))}
          <Suspense fallback="Loading chart…">
            {c ? <ChartPanel chart={c} /> : (r.error ?? r.data?.notices[0] ?? "Loading…")}
          </Suspense>
          <a className="text-primary" href={"/analytics?section=" + Math.ceil(id / 8)}>
            Open Analytics ↗
          </a>
        </div>
      )}
    </details>
  );
}
