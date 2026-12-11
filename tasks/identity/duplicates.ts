import { defineTask } from "nitro/task";
import { runDuplicateJury } from "../../src/shared/infra/identity/duplicate-jury.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { duplicateJuryOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:duplicates",
    description:
      "Duplicate jury: two blind readers from different model families resolve possible-duplicate pairs the merge gate cannot, once both have earned a vote on the controls; both must agree and quote the reports",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:duplicates] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:duplicates",
      "schedule",
      () => runDuplicateJury(),
      duplicateJuryOutcome,
    );
    console.log(
      `[identity:duplicates] ${r.ran ? "ran" : "skipped"} - ${duplicateJuryOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
