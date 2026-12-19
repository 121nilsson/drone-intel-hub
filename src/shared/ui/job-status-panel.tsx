import { useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { cn } from "@/lib/utils";
import { fetchTaskStatus } from "@/shared/infra/evaluation/evaluation.functions";
import type { TaskRun, TaskStatus } from "@/shared/infra/task-runs.server";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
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
  return (
    <time className="font-mono tabular-nums" dateTime={at}>
      {new Date(at).toUTCString()}
    </time>
  );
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

/** A job a person should look at first: its last run failed, or it raised an alert or keeps failing. */
function needsAttention(t: TaskStatus): boolean {
  const status = t.last?.status;
  return (
    status === "failed" || status === "interrupted" || status === "alert" || t.recentFailures > 0
  );
}

function summarize(jobs: TaskStatus[]) {
  return {
    total: jobs.length,
    failed: jobs.filter((t) => t.last?.status === "failed" || t.last?.status === "interrupted")
      .length,
    switchedOff: jobs.filter((t) => t.switchOn === false).length,
    neverRun: jobs.filter((t) => !t.last).length,
  };
}

function Summary({ jobs }: { jobs: TaskStatus[] }) {
  const n = summarize(jobs);
  return (
    <p className="mt-2 text-xs text-muted-foreground" data-testid="job-summary">
      {`${n.total} jobs · ${n.failed} failed or cut off in their last run · ${n.switchedOff} skipped, switch off · ${n.neverRun} never run`}
    </p>
  );
}

function Job({ t }: { t: TaskStatus }) {
  const last = t.last;
  // Keep the earlier run that did work visible alongside a recorded skip.
  const lastWorked = last?.status === "skipped" ? t.lastWorked : undefined;
  const [open, setOpen] = useState(false);
  return (
    <li className="min-h-(--row-height) space-y-1.5 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-sm font-semibold">{t.label}</h3>
        <span className="font-mono text-[11px] text-muted-foreground">{t.every}</span>
        <Tag tone={last ? TONE[last.status] : "muted"} mono>
          {last ? `Recorded outcome: ${last.status}` : "No run records returned"}
        </Tag>
        {t.switchOn === false && (
          <Tag tone="warning" mono title={`Switch ${t.switch} is off`}>
            switch off
          </Tag>
        )}
        {last && (
          <span
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            title={last.summary}
          >
            <Timestamp at={last.startedAt} />
            {last.trigger === "manual" && " (button)"}
            {last.durationMs !== undefined && ` · took ${duration(last.durationMs)}`}
            {last.summary && ` · ${last.summary}`}
          </span>
        )}
      </div>
      {last?.error && <p className="truncate text-xs text-destructive">{last.error}</p>}
      {t.recentFailures > 0 && (
        <p className="text-xs text-destructive">
          {t.recentFailures} of the last 20 runs failed or were cut off.
        </p>
      )}
      <DisclosureRow
        as="div"
        size="sm"
        title="Details"
        open={open}
        onToggle={() => setOpen((o) => !o)}
      >
        <div className="space-y-1.5 text-xs">
          <p className="text-muted-foreground">{t.does}</p>
          {t.switch && (
            <p className="font-mono text-[11px] text-muted-foreground">
              Switch {t.switch} is {t.switchOn ? "on" : "off"}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {t.recentMs.length > 1 && <Sparkline values={t.recentMs} width={80} height={16} />}
            {t.typicalMs !== undefined && (
              <span className="font-mono text-[11px] text-muted-foreground">
                typically {duration(t.typicalMs)}
              </span>
            )}
          </div>
          {last?.summary && <p className="break-words text-muted-foreground">{last.summary}</p>}
          {last?.error && <p className="break-words text-destructive">{last.error}</p>}
          {lastWorked && (
            <RunLine run={lastWorked} prefix="Last recorded run that did work started" />
          )}
          {t.nextRunAt && (
            <p className="font-mono text-[11px] text-muted-foreground">
              Reported next scheduled run <Timestamp at={t.nextRunAt} />
            </p>
          )}
        </div>
      </DisclosureRow>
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
    <Panel title="Automation status" icon={Activity}>
      <p className="text-xs text-muted-foreground">Current job status is unknown.</p>
      <div
        role="status"
        className={cn(
          "text-xs text-muted-foreground",
          unavailable && "mt-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-warning",
        )}
      >
        {unavailable && "Job status read unavailable."}
        {unavailable && !!jobs?.length && " Showing last-known job records."}
        {!unavailable && !jobs && "Loading recorded job outcomes…"}
        {jobs?.length === 0 && " The last successful read returned no job records."}
      </div>
      {jobs && jobs.length > 0 && <Summary jobs={jobs} />}
      {jobs && jobs.length > 0 && (
        <ul className="mt-2 divide-y divide-border border-t border-border">
          {[...jobs.filter(needsAttention), ...jobs.filter((t) => !needsAttention(t))].map((t) => (
            <Job key={t.name} t={t} />
          ))}
        </ul>
      )}
    </Panel>
  );
}
