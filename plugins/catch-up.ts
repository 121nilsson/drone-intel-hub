import { definePlugin } from "nitro";
import { runTask } from "nitro/task";
import { describeMiss, overdueTasks } from "../src/shared/contracts/catch-up";
import { SCHEDULED_TASKS } from "../src/shared/contracts/scheduled-tasks";

const FIRST_PASS_MS = 90_000;
const EVERY_MS = 30 * 60_000;

/**
 * Runs the scheduled jobs that were due while the server was down or the machine asleep: Nitro
 * fires a job only on its tick, and the daily checks that take back wrong autonomous decisions
 * would otherwise never run on a machine that sleeps at their hour. A while after start, then
 * every 30 minutes, it asks task_runs when each job last started and runs the overdue ones one at
 * a time. It decides nothing: each job still reads its own switch.
 *
 * A job is started at most once for a given missed tick by this process, even when it throws
 * before recording a run, so a failing job is not retried in a loop.
 */
export default definePlugin(() => {
  const attempted = new Map<string, number>();
  let busy = false;

  async function pass() {
    if (busy) return;
    busy = true;
    try {
      const { serverServices } = await import("../src/shared/infra/server-services.server");
      if (!serverServices().backend.capabilities.sql) return;
      const { lastTaskStarts } = await import("../src/shared/infra/task-runs.server");
      const now = new Date();
      const overdue = overdueTasks(SCHEDULED_TASKS, await lastTaskStarts(), now);
      for (const o of overdue) {
        if (attempted.get(o.name) === o.tick.getTime()) continue;
        attempted.set(o.name, o.tick.getTime());
        console.log(`[catch-up] ${describeMiss(o, now)}`);
        try {
          await runTask(o.name, { payload: { catchUp: true } });
        } catch (e) {
          console.error(`[catch-up] ${o.name} failed`, e);
        }
      }
    } catch (e) {
      console.error("[catch-up] pass failed", e);
    } finally {
      busy = false;
    }
  }

  setTimeout(() => void pass(), FIRST_PASS_MS).unref?.();
  setInterval(() => void pass(), EVERY_MS).unref?.();
});
