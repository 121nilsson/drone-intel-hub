/** Running a scheduled job and writing down how it went. */

import type { TaskRunStatus, TaskTrigger } from "@/shared/contracts/task-run-repo";
import { serverServices } from "@/shared/infra/server-services.server";

export interface TaskOutcome {
  status: "ok" | "skipped" | "alert";
  summary: string;
}

/** Rows older than this are dropped as new runs are recorded; the sync alone writes 144 a day. */
const KEEP_DAYS = 30;
/** Long syncs can take over an hour. Only silence counts towards the timeout. */
const HEARTBEAT_MS = 5 * 60_000;
export const INTERRUPTED_AFTER_MS = 60 * 60_000;

/**
 * Run a background job and record how it went. Recording never decides the job's fate: without
 * a database, or when the log write fails, the job still runs and its result or error is passed
 * through unchanged.
 */
export async function recordTaskRun<T>(
  task: string,
  trigger: TaskTrigger,
  run: () => Promise<T>,
  outcome: (result: T) => TaskOutcome,
): Promise<T> {
  const id = await start(task, trigger);
  const started = Date.now();
  const timer = id === undefined ? undefined : keepAlive(id);
  try {
    const result = await run();
    const o = outcome(result);
    await finish(id, Date.now() - started, o.status, o.summary);
    return result;
  } catch (e) {
    await finish(id, Date.now() - started, "failed", undefined, (e as Error)?.message ?? String(e));
    throw e;
  } finally {
    clearInterval(timer);
  }
}

function keepAlive(id: number) {
  let pending = false;
  const timer = setInterval(async () => {
    if (pending) return;
    pending = true;
    try {
      await serverServices().taskRuns.heartbeat(id);
    } catch (e) {
      console.error("[task-runs] could not record heartbeat", e);
    } finally {
      pending = false;
    }
  }, HEARTBEAT_MS);
  timer.unref?.();
  return timer;
}

async function start(task: string, trigger: TaskTrigger): Promise<number | undefined> {
  try {
    await serverServices().taskRuns.maintain(KEEP_DAYS, INTERRUPTED_AFTER_MS);
  } catch (e) {
    console.error("[task-runs] could not maintain run history", e);
  }
  try {
    return await serverServices().taskRuns.begin(task, trigger);
  } catch (e) {
    console.error(`[task-runs] could not record start of ${task}`, e);
    return undefined;
  }
}

async function finish(
  id: number | undefined,
  durationMs: number,
  status: TaskRunStatus,
  summary?: string,
  error?: string,
) {
  if (id === undefined) return;
  try {
    await serverServices().taskRuns.finish(id, {
      durationMs,
      status,
      summary: summary?.slice(0, 500) ?? null,
      error: error?.slice(0, 2000) ?? null,
    });
  } catch (e) {
    console.error("[task-runs] could not record finish", e);
  }
}
