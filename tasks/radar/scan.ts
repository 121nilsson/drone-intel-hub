import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { runRadarScan } from "../../src/shared/infra/radar/scan.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { radarOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "radar:scan",
    description:
      "Radar: one row per judged post and system, never changed afterwards, and the night's result",
  },
  async run(event) {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[radar:scan] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    // Only words the job's line: plugins/radar-night.ts asks for a run outside its hour.
    const atStart = event.payload["atStart"] === true;
    const r = await recordTaskRun(
      "radar:scan",
      "schedule",
      () => runRadarScan({ atStart }),
      radarOutcome,
    );
    console.log(`[radar:scan] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    if (r.alert) console.error(`[radar:scan] ${r.alert}`);
    return { result: r.reason };
  },
});
