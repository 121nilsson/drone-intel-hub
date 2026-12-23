import { useEffect, useMemo, useState } from "react";
import { headlineCount, headlineTrend, type HeadlinePoint } from "@/entities/drone/headline-count";
import { useDrones } from "@/shared/infra/use-services";
import { fetchHeadlineHistory } from "./analytics.functions";

/** The project's first number as every page shows it: today's count and what it was. */
export function useHeadline() {
  const drones = useDrones();
  const count = useMemo(() => headlineCount(drones), [drones]);
  const [history, setHistory] = useState<HeadlinePoint[] | "loading" | "failed">("loading");
  useEffect(() => {
    let live = true;
    fetchHeadlineHistory().then(
      (points) => live && setHistory(points),
      () => live && setHistory("failed"),
    );
    return () => {
      live = false;
    };
  }, []);
  const trend =
    history === "loading"
      ? "Loading earlier counts…"
      : history === "failed"
        ? "Earlier counts could not be loaded."
        : headlineTrend(count, history, Date.now());
  return { count, trend };
}
