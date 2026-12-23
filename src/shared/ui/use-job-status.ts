import { useEffect, useState } from "react";
import { fetchTaskStatus } from "@/shared/infra/evaluation/evaluation.functions";
import type { TaskStatus } from "@/shared/infra/task-runs.server";

const REFRESH_MS = 30_000;

export interface JobStatus {
  jobs: TaskStatus[] | null;
  /** The last read failed; `jobs` is then what the read before it returned, if any. */
  unavailable: boolean;
}

/** The recorded runs of the server's jobs, read again every 30 seconds; a late answer never wins. */
export function useJobStatus(): JobStatus {
  const [status, setStatus] = useState<JobStatus>({ jobs: null, unavailable: false });
  useEffect(() => {
    let active = true;
    let requested = 0;
    let latestSettled = 0;

    async function load() {
      const request = ++requested;
      try {
        const jobs = await fetchTaskStatus();
        if (!active || request < latestSettled) return;
        latestSettled = request;
        setStatus({ jobs, unavailable: false });
      } catch {
        if (!active || request < latestSettled) return;
        latestSettled = request;
        setStatus((previous) => ({ ...previous, unavailable: true }));
      }
    }

    void load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);
  return status;
}

/**
 * The job is broken now: its latest run failed or was cut off, or none has started for two of its periods. A
 * run that failed before a good one is history, and the job's own row still counts it.
 */
export const jobBroken = (t: TaskStatus): boolean =>
  t.last?.status === "failed" || t.last?.status === "interrupted" || t.late === true;

/** A job to look at first: broken, or its latest run ended with an alert. */
export const needsAttention = (t: TaskStatus): boolean =>
  jobBroken(t) || t.last?.status === "alert";
