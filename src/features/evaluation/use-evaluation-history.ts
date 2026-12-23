import { useEffect, useState } from "react";
import {
  fetchEvalKeyTrends,
  fetchEvalReports,
} from "@/shared/infra/evaluation/evaluation.functions";
import type { EvalKeyTrend, EvalReportRow } from "@/shared/infra/evaluation/evaluation.server";
import { fetchRecall, type RecallView } from "@/shared/infra/evaluation/recall.functions";

/** Loading and failed are said as such: neither is an empty result. */
export type Loaded<T> = "loading" | "failed" | T;

function useLoaded<T>(fetch: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>("loading");
  useEffect(() => {
    let stop = false;
    fetch()
      .then((v) => !stop && setState(() => v))
      .catch((e) => {
        console.error("[evaluation] could not be loaded", e);
        if (!stop) setState("failed");
      });
    return () => {
      stop = true;
    };
  }, [fetch]);
  return state;
}

const recall = (): Promise<RecallView> => fetchRecall();
/** Newest first. */
const reports = (): Promise<EvalReportRow[]> => fetchEvalReports();
const keyTrends = (): Promise<EvalKeyTrend[]> => fetchEvalKeyTrends();

/** What the scheduled runs have stored: recall, the reader's scores, and its scores per attribute. */
export function useEvaluationHistory() {
  return {
    recall: useLoaded(recall),
    reports: useLoaded(reports),
    keyTrends: useLoaded(keyTrends),
  };
}
