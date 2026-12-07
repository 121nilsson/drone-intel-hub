import { defineTask } from "nitro/task";
import { runMergePromotion } from "../../src/shared/infra/identity/merge-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { mergesOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:merges",
    description:
      "Merge identity: merge entries the reports show to be one system, withdraw what no longer holds",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:merges] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:merges",
      "schedule",
      () => runMergePromotion(),
      mergesOutcome,
    );
    console.log(`[identity:merges] ${r.ran ? "ran" : "skipped"} - ${mergesOutcome(r).summary}`);
    return { result: r.reason };
  },
});
