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
      className="min-w-0 rounded-lg border border-border bg-card text-sm"
    >
      <summary className="cursor-pointer rounded-lg px-(--panel-pad) py-2.5 font-medium text-primary hover:bg-muted">
        Analytics · {label} · 30 days
      </summary>
      {end > 0 && (
        <div className="space-y-2 border-t border-border p-(--panel-pad) text-sm text-muted-foreground">
          {c &&
            r.data?.notices.map((n) => (
              <p className="text-warning" key={n}>
                {n}
              </p>
            ))}
          <Suspense fallback="Loading chart…">
            {c ? <ChartPanel chart={c} /> : (r.error ?? r.data?.notices[0] ?? "Loading…")}
          </Suspense>
          <a
            className="inline-flex text-xs font-semibold text-primary underline-offset-[3px] hover:underline"
            href={"/analytics?section=" + Math.ceil(id / 8)}
          >
            Open Analytics ↗
          </a>
        </div>
      )}
    </details>
  );
}
