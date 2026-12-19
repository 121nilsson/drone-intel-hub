import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import {
  runAutoSync,
  runScheduledAutoSync,
} from "../../src/shared/infra/sources/source-sync.server";
import { recordTaskRun, syncOutcome } from "../../src/shared/infra/task-runs.server";

/**
 * Scheduled auto-ingest. Nitro drives this on the cron in vite.config.ts.
 *
 * The floor is enforced by the shared throttle in sync_state (a compare-and-swap claim), not
 * here, so the same guard protects the manual "Sync all now" button. It sits just under the
 * 10-minute cron period so a tick is never skipped by jitter, but a run (bounded to an 8-minute
 * AI window) cannot overlap the next one.
 */
export default defineTask({
  meta: {
    name: "sources:sync",
    description: "Poll monitored sources and ingest new drone reports",
  },
  async run(event) {
    await ensureMigrated();
    const minIntervalMs = 9 * 60_000;
    // Nitro exposes a task-invocation HTTP route in its dev preset. Its payload is browser
    // input, so it cannot enroll captures. The built Node cron sets scheduledTime itself.
    const scheduled =
      import.meta.env.PROD &&
      typeof event.payload["scheduledTime"] === "number" &&
      Number.isFinite(event.payload["scheduledTime"]);
    const res = await recordTaskRun(
      "sources:sync",
      "schedule",
      () => (scheduled ? runScheduledAutoSync(minIntervalMs) : runAutoSync({ minIntervalMs })),
      syncOutcome,
    );
    console.log(`[sources:sync] ${res.ran ? "ran" : "skipped"} - ${res.reason}`);
    return { result: res.reason };
  },
});
