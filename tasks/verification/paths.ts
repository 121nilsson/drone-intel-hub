import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runVerifierPathBrake } from "../../src/shared/infra/evaluation/verifier-path-brake.server";
import { ranOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "verification:paths",
    description:
      "Verifier paths: constructed errors on real posts per pass path; holds a path that lets them through",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[verification:paths] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "verification:paths",
      "schedule",
      runVerifierPathBrake,
      ranOutcome,
    );
    console.log(`[verification:paths] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
