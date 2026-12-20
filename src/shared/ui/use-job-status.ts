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

/** A job a person should look at first: its last run failed, raised an alert, or keeps failing. */
export function needsAttention(t: TaskStatus): boolean {
  const status = t.last?.status;
  return (
    status === "failed" || status === "interrupted" || status === "alert" || t.recentFailures > 0
  );
}
