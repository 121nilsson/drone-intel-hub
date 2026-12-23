import { useState } from "react";
import { cn } from "@/lib/utils";
import type { TaskRun, TaskStatus } from "@/shared/infra/task-runs.server";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { dateTime } from "@/shared/ui/format";
import { Panel, Sparkline, Tag } from "@/shared/ui/primitives";
import { jobBroken, needsAttention, useJobStatus, type JobStatus } from "./use-job-status";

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
      {dateTime(at)} UTC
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

function summarize(jobs: TaskStatus[]) {
  return {
    total: jobs.length,
    failed: jobs.filter((t) => t.last?.status === "failed" || t.last?.status === "interrupted")
      .length,
    switchedOff: jobs.filter((t) => t.switchOn === false).length,
    late: jobs.filter((t) => t.late).length,
    neverRun: jobs.filter((t) => !t.last).length,
  };
}

/** One job: its last recorded run on one line, what it does and its history once opened. */
function Job({ t }: { t: TaskStatus }) {
  const last = t.last;
  // Keep the earlier run that did work visible alongside a recorded skip.
  const lastWorked = last?.status === "skipped" ? t.lastWorked : undefined;
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      size="sm"
      className="rounded-none border-x-0 border-t-0 bg-transparent last:border-b-0"
      title={t.label}
      meta={
        <>
          {t.switchOn === false && (
            <Tag tone="warning" mono title={`Switch ${t.switch} is off`}>
              switch off
            </Tag>
          )}
          <span className="hidden whitespace-nowrap sm:inline">{t.every}</span>
          {last ? (
            <span className="whitespace-nowrap">
              <Timestamp at={last.startedAt} />
              {last.trigger === "manual" && " (button)"}
              {last.durationMs !== undefined && ` · ${duration(last.durationMs)}`}
            </span>
          ) : null}
          {t.late && (
            <Tag tone="danger" mono title={`It runs ${t.every} and has not started since`}>
              did not run
            </Tag>
          )}
          <Tag tone={last ? TONE[last.status] : "muted"} mono>
            {last ? `recorded ${last.status}` : "No run records returned"}
          </Tag>
        </>
      }
      description={
        last?.error || last?.summary || t.recentFailures > 0 ? (
          <>
            {t.recentFailures > 0 && (
              <span className="block">
                {t.recentFailures} of the last 20 runs failed or were cut off
                {jobBroken(t) ? "." : "; the latest did not."}
              </span>
            )}
            {last?.error ? (
              <span className="line-clamp-2 text-destructive" title={last.error}>
                {last.error}
              </span>
            ) : (
              last?.summary && (
                <span className="line-clamp-2" title={last.summary}>
                  {last.summary}
                </span>
              )
            )}
          </>
        ) : undefined
      }
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="space-y-1.5 pl-6 text-xs">
        <p className="text-muted-foreground">{t.does}</p>
        <p className="font-mono text-[11px] text-muted-foreground">
          {t.every}
          {t.switch && ` · switch ${t.switch} is ${t.switchOn ? "on" : "off"}`}
        </p>
        {last?.summary && <p className="break-words text-muted-foreground">{last.summary}</p>}
        {last?.error && <p className="break-words text-destructive">{last.error}</p>}
        {lastWorked && (
          <RunLine run={lastWorked} prefix="Last recorded run that did work started" />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {t.recentMs.length > 1 && <Sparkline values={t.recentMs} width={80} height={16} />}
          {t.typicalMs !== undefined && (
            <span className="font-mono text-[11px] text-muted-foreground">
              typically {duration(t.typicalMs)}
            </span>
          )}
        </div>
        {t.nextRunAt && (
          <p className="font-mono text-[11px] text-muted-foreground">
            Reported next scheduled run <Timestamp at={t.nextRunAt} />
          </p>
        )}
      </div>
    </DisclosureRow>
  );
}

/** The jobs whose last run was fine, folded under the ones that need a look. */
function Fine({ jobs }: { jobs: TaskStatus[] }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      className="mt-3"
      title="Other jobs"
      description="Latest recorded run fine, skipped, or not run yet"
      count={jobs.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <ul aria-label="Other jobs" className="-m-3">
        {jobs.map((t) => (
          <Job key={t.name} t={t} />
        ))}
      </ul>
    </DisclosureRow>
  );
}

/**
 * Recorded outcomes and schedule information for the server's background jobs. A row is the last
 * recorded run, not the job's state now: a run that never recorded its end looks like the run
 * before it until the next one does.
 */
export function JobStatusView({ status, id }: { status: JobStatus; id?: string | undefined }) {
  const { jobs, unavailable } = status;
  const attention = jobs?.filter(needsAttention) ?? [];
  const fine = jobs?.filter((t) => !needsAttention(t)) ?? [];
  const n = jobs?.length ? summarize(jobs) : null;
  return (
    <Panel
      id={id}
      title="Jobs"
      right={
        n && (
          <span className="text-xs text-muted-foreground" data-testid="job-summary">
            {`${n.total} jobs · ${n.failed} failed or cut off in their last run · ${n.late ? `${n.late} did not run on time · ` : ""}${n.switchedOff} skipped, switch off · ${n.neverRun} never run`}
          </span>
        )
      }
    >
      <p className="text-xs text-muted-foreground">
        Each row is the job&apos;s last recorded run. <span>Current job status is unknown.</span> A
        run that is going now, or that stopped without a record, shows only when the next record
        arrives.
      </p>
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
      {attention.length > 0 && (
        <ul
          aria-label="Jobs that need a look"
          className="mt-3 overflow-hidden rounded-lg border border-border"
        >
          {attention.map((t) => (
            <Job key={t.name} t={t} />
          ))}
        </ul>
      )}
      {fine.length > 0 &&
        (attention.length ? (
          <Fine jobs={fine} />
        ) : (
          <ul aria-label="Jobs" className="mt-3 overflow-hidden rounded-lg border border-border">
            {fine.map((t) => (
              <Job key={t.name} t={t} />
            ))}
          </ul>
        ))}
    </Panel>
  );
}

/** The jobs panel with its own reading, for a page that does not show the jobs elsewhere. */
export function JobStatusPanel() {
  return <JobStatusView status={useJobStatus()} />;
}
