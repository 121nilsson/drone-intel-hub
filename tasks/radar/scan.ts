import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { runRadarScan } from "../../src/shared/infra/radar/scan.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { ranOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "radar:scan",
    description: "Radar recording: one row per judged post and system, never changed afterwards",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[radar:scan] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun("radar:scan", "schedule", () => runRadarScan(), ranOutcome);
    console.log(`[radar:scan] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
