import { defineTask } from "nitro/task";
import { runJury } from "../../src/shared/infra/identity/jury.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { juryOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:jury",
    description:
      "AI brake: two blind readers check a sample of applied identity decisions against hard controls, and withdraw one only when both say it was wrong",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:jury] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun("identity:jury", "schedule", () => runJury(), juryOutcome);
    console.log(`[identity:jury] ${r.ran ? "ran" : "skipped"} - ${juryOutcome(r).summary}`);
    return { result: r.reason };
  },
});
