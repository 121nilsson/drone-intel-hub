import type { Query, Report } from "@/entities/analytics/charts";
import type { Analytics } from "@/shared/contracts/analytics";
import { useServices } from "@/shared/infra/use-services";
import { useEffect, useState } from "react";
const cache = new WeakMap<Analytics, Map<string, { until: number; result: Promise<Report> }>>();
function read(fn: Analytics, q: Query) {
  const requests = cache.get(fn) ?? new Map<string, { until: number; result: Promise<Report> }>();
  cache.set(fn, requests);
  const k = JSON.stringify(q),
    saved = requests.get(k);
  if (saved && saved.until > Date.now()) return saved.result;
  if (requests.size > 24) requests.delete(requests.keys().next().value!);
  const result = fn(q).catch((e: unknown) => {
    requests.delete(k);
    throw e;
  });
  requests.set(k, { until: Date.now() + 60000, result });
  return result;
}
export function useReport(query: Query | null) {
  const { analytics } = useServices();
  const key = JSON.stringify(query);
  const [state, set] = useState<{ key: string; data?: Report; error?: string }>({ key: "" });
  useEffect(() => {
    if (key === "null") return;
    let active = true;
    const q = JSON.parse(key) as Query;
    if (!Number.isFinite(q.start) || !Number.isFinite(q.end) || q.start >= q.end) {
      set({ key, error: "Choose a valid date range." });
      return;
    }
    read(analytics, q).then(
      (data) => {
        if (active) set({ key, data });
      },
      () => {
        if (active)
          set({ key, error: "Could not load analytics from server storage. Refresh to retry." });
      },
    );
    return () => {
      active = false;
    };
  }, [analytics, key]);
  return state.key === key ? state : { key };
}
