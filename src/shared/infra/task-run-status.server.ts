/** Reading the run history back: what each scheduled job did last and when it runs next. */

import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { TaskRunRow, TaskRunStatus, TaskTrigger } from "@/shared/contracts/task-run-repo";
import {
  AUTONOMY_SWITCHES,
  type AutonomySwitchName,
} from "@/shared/infra/autonomy/switches.server";
import { switchOn } from "@/shared/infra/autonomy/stored-switches.server";
import { OVERDUE_PERIODS } from "@/entities/ops/notable";
import { cronPeriodMs } from "@/shared/contracts/catch-up";
import { nextCronRun } from "@/shared/infra/cron";
import { serverServices } from "@/shared/infra/server-services.server";
import { INTERRUPTED_AFTER_MS } from "./task-run-record.server";

export interface TaskRun {
  trigger: TaskTrigger;
  startedAt: string;
  durationMs?: number;
  status: TaskRunStatus;
  summary?: string;
  error?: string;
}

export interface TaskStatus {
  name: string;
  label: string;
  every: string;
  does: string;
  nextRunAt?: string;
  /** The most recent run, whatever it did. */
  last?: TaskRun;
  /** The most recent run that did work (not skipped), for "last did something". */
  lastWorked?: TaskRun;
  /** Median duration of recent runs that did work. */
  typicalMs?: number;
  /** Durations of recent runs that did work, oldest first, for a sparkline. */
  recentMs: number[];
  /** Failed or interrupted runs among the last 20. */
  recentFailures: number;
  /** It should have started again by now: its newest start is older than two of its own periods. */
  late?: true;
  /** The autonomy switch this job names, and whether it is on now. Both absent without a switch. */
  switch?: string;
  switchOn?: boolean;
}

/** Recorded as running and heard from lately; a long silence is a run that was cut off. */
export const isRunning = (r: TaskRunRow, now: number): boolean =>
  r.status === "running" && now - (r.heartbeatAt ?? r.startedAt).getTime() <= INTERRUPTED_AFTER_MS;

function toRun(r: TaskRunRow, now: number): TaskRun {
  const status = r.status === "running" && !isRunning(r, now) ? "interrupted" : r.status;
  return {
    trigger: r.trigger,
    startedAt: r.startedAt.toISOString(),
    status,
    ...(r.durationMs !== null ? { durationMs: r.durationMs } : {}),
    ...(r.summary ? { summary: r.summary } : {}),
    ...(r.error ? { error: r.error } : {}),
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Status of every scheduled job; recorded history is empty without a database. */
export async function listTaskStatus(now = new Date()): Promise<TaskStatus[]> {
  let rows: TaskRunRow[] = [];
  try {
    rows = await serverServices().taskRuns.recent();
  } catch (e) {
    console.error("[task-runs] could not read status", e);
  }
  const t = now.getTime();
  const switched = new Map<string, boolean>();
  for (const name of new Set(SCHEDULED_TASKS.map((task) => task.switch)))
    if (name && name in AUTONOMY_SWITCHES)
      try {
        switched.set(name, await switchOn(name as AutonomySwitchName));
      } catch (e) {
        console.error(`[task-runs] could not read the switch ${name}`, e);
      }
  return SCHEDULED_TASKS.map((task) => {
    const runs = rows.filter((r) => r.task === task.name).map((r) => toRun(r, t));
    const worked = runs.filter((r) => r.status !== "skipped" && r.status !== "running");
    const durations = worked
      .filter((r) => r.durationMs !== undefined && r.status !== "interrupted")
      .map((r) => r.durationMs!);
    const next = nextCronRun(task.cron, now);
    const typicalMs = median(durations);
    // The same rule the overdue alert uses (entities/ops/notable.ts), so page and alert agree.
    const late =
      runs[0] !== undefined &&
      // One that is still going has started; the next cannot until it is done.
      runs[0].status !== "running" &&
      t - Date.parse(runs[0].startedAt) > OVERDUE_PERIODS * cronPeriodMs(task.cron);
    return {
      name: task.name,
      label: task.label,
      every: task.every,
      does: task.does,
      ...(next ? { nextRunAt: next.toISOString() } : {}),
      ...(runs[0] ? { last: runs[0] } : {}),
      ...(worked[0] ? { lastWorked: worked[0] } : {}),
      ...(typicalMs !== undefined ? { typicalMs } : {}),
      ...(late ? { late: true as const } : {}),
      recentMs: durations.slice(0, 20).reverse(),
      recentFailures: runs
        .slice(0, 20)
        .filter((r) => r.status === "failed" || r.status === "interrupted").length,
      ...(task.switch && switched.has(task.switch)
        ? { switch: task.switch, switchOn: switched.get(task.switch)! }
        : {}),
    };
  });
}

/**
 * When each job last started, whatever came of it (a skip or a failure still started). Empty
 * without a database. Jobs with no recorded run are absent.
 */
export async function lastTaskStarts(): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  const rows = await serverServices().taskRuns.recent();
  for (const r of rows) {
    const seen = out.get(r.task);
    if (!seen || r.startedAt > seen) out.set(r.task, r.startedAt);
  }
  return out;
}
