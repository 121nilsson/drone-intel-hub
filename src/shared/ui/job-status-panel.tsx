import { useEffect, useState } from "react";
import { fetchTaskStatus } from "@/shared/infra/evaluation/evaluation.functions";
import type { TaskRun, TaskStatus } from "@/shared/infra/task-runs.server";
import { Panel, Sparkline, Tag } from "@/shared/ui/primitives";

const REFRESH_MS = 30_000;

const TONE: Record<TaskRun["status"], "success" | "warning" | "danger" | "info" | "muted"> = {
  ok: "success",
  skipped: "muted",
  running: "info",
  alert: "warning",
  failed: "danger",
  interrupted: "danger",
};

function duration(ms: number | undefined): string {
  if (ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

function Timestamp({ at }: { at: string }) {
  return <time dateTime={at}>{new Date(at).toUTCString()}</time>;
}

function RunLine({ run, prefix }: { run: TaskRun; prefix: string }) {
  return (
    <p className="break-words text-xs text-muted-foreground">
      {prefix} <Timestamp at={run.startedAt} />
      {run.trigger === "manual" && " (button)"}
      {run.durationMs !== undefined && ` · took ${duration(run.durationMs)}`}
      {run.summary && ` · ${run.summary}`}
    </p>
  );
}

function Job({ t }: { t: TaskStatus }) {
  const last = t.last;
  // Keep the earlier run that did work visible alongside a recorded skip.
  const lastWorked = last?.status === "skipped" ? t.lastWorked : undefined;
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-medium">{t.label}</span>
          <span className="font-mono text-[11px] text-muted-foreground">{t.every}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {t.recentMs.length > 1 && <Sparkline values={t.recentMs} width={80} height={16} />}
          {t.typicalMs !== undefined && (
            <span className="font-mono text-[11px] text-muted-foreground">
              typically {duration(t.typicalMs)}
            </span>
          )}
          <Tag tone={last ? TONE[last.status] : "muted"} mono>
            {last ? `Recorded outcome: ${last.status}` : "No run records returned"}
          </Tag>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t.does}</p>
      {last ? <RunLine run={last} prefix="Last recorded run started" /> : null}
      {lastWorked && <RunLine run={lastWorked} prefix="Last recorded run that did work started" />}
      {last?.error && <p className="break-words text-xs text-destructive">{last.error}</p>}
      {t.recentFailures > 0 && (
        <p className="text-xs text-destructive">
          {t.recentFailures} of the last 20 runs failed or were cut off.
        </p>
      )}
      {t.nextRunAt && (
        <p className="font-mono text-[11px] text-muted-foreground">
          Reported next scheduled run <Timestamp at={t.nextRunAt} />
        </p>
      )}
    </li>
  );
}

/** Recorded outcomes and schedule information for the server's background jobs. */
export function JobStatusPanel() {
  const [status, setStatus] = useState<{
    jobs: TaskStatus[] | null;
    unavailable: boolean;
  }>({ jobs: null, unavailable: false });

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

    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const { jobs, unavailable } = status;
  return (
    <Panel title="Automation status">
      <p className="text-xs text-muted-foreground">Current job status is unknown.</p>
      <div role="status" className="text-xs text-muted-foreground">
        {unavailable && "Job status read unavailable."}
        {unavailable && !!jobs?.length && " Showing last-known job records."}
        {!unavailable && !jobs && "Loading recorded job outcomes…"}
        {jobs?.length === 0 && " The last successful read returned no job records."}
      </div>
      {jobs && jobs.length > 0 && (
        <ul className="mt-2 divide-y divide-border border-t border-border">
          {jobs.map((t) => (
            <Job key={t.name} t={t} />
          ))}
        </ul>
      )}
    </Panel>
  );
}
