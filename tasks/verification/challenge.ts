import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runChallenger } from "../../src/shared/infra/verification/challenger.server";
import { challengerOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "verification:challenge",
    description:
      "Challenger: a model of another family reads the second reader's unbacked contradictions blind",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[verification:challenge] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "verification:challenge",
      "schedule",
      runChallenger,
      challengerOutcome,
    );
    console.log(`[verification:challenge] ${challengerOutcome(r).summary}`);
    return { result: r.reason };
  },
});
