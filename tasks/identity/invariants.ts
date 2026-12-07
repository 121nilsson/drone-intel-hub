import { defineTask } from "nitro/task";
import { runInvariantsAndBreaker } from "../../src/shared/infra/identity/invariants.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { invariantsOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:invariants",
    description:
      "Catalogue invariants and breaker: take back the autonomous decision behind a violation, and a paused category's recent decisions",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:invariants] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:invariants",
      "schedule",
      () => runInvariantsAndBreaker(),
      invariantsOutcome,
    );
    console.log(
      `[identity:invariants] ${r.ran ? "ran" : "skipped"} - ${invariantsOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
