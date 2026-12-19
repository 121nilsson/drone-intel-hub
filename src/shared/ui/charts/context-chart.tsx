import { day } from "@/entities/analytics/charts";
import { lazy, Suspense, useState } from "react";
import { DisclosureRow } from "../disclosure-row";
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
    <DisclosureRow
      as="div"
      title={`Analytics · ${label}`}
      meta="30 days"
      open={end > 0}
      onToggle={() => set(end > 0 ? 0 : Date.now())}
    >
      <div className="space-y-2 text-sm text-muted-foreground">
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
    </DisclosureRow>
  );
}
