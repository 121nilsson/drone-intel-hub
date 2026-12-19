import { useEffect, useState } from "react";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";
import { fetchModelRouteReport } from "@/shared/infra/autonomy/model-route-report.functions";

export interface RouteReportState {
  report: ModelRouteReport | null;
  error: string | null;
}

/** Read once by the page, so its header and the panel show the same report. */
export function useModelRouteReport(): RouteReportState {
  const [state, setState] = useState<RouteReportState>({ report: null, error: null });
  useEffect(() => {
    let cancelled = false;
    // Deferred so a transport that fails synchronously still lands in the error state.
    Promise.resolve()
      .then(() => fetchModelRouteReport())
      .then(
        (report) => {
          if (!cancelled) setState({ report, error: null });
        },
        (e: unknown) => {
          if (!cancelled)
            setState({ report: null, error: e instanceof Error ? e.message : String(e) });
        },
      );
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}
