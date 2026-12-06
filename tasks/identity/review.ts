import { defineTask } from "nitro/task";
import { runSystemReview } from "../../src/shared/infra/identity/system-review.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun, reviewOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:review",
    description: "System review: a model reads one system through its reports and proposes names",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:review] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun("identity:review", "schedule", runSystemReview, reviewOutcome);
    console.log(`[identity:review] ${r.ran ? "ran" : "skipped"} - ${reviewOutcome(r).summary}`);
    return { result: r.reason };
  },
});
