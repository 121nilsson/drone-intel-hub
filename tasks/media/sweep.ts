import { defineTask } from "nitro/task";
import { runMediaSweep } from "../../src/shared/infra/media/sweep.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { mediaSweepOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:sweep",
    description: "Image sweep: delete the stored bytes of pictures no post refers to any more",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:sweep] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:sweep",
      "schedule",
      () => runMediaSweep(),
      mediaSweepOutcome,
    );
    console.log(`[media:sweep] ${r.ran ? "ran" : "skipped"} - ${mediaSweepOutcome(r).summary}`);
    return { result: r.reason };
  },
});
