import { defineTask } from "nitro/task";
import { runKindCheck } from "../../src/shared/infra/media/kind-check.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { junkFilterOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:kind",
    description: "Kind check: set pictures aside on the pages of systems of another kind",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:kind] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:kind",
      "schedule",
      () => runKindCheck(),
      junkFilterOutcome,
    );
    console.log(`[media:kind] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
