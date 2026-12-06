import { defineTask } from "nitro/task";
import { runSpecKeyReview } from "../../src/shared/infra/identity/spec-key-review.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun, specKeyReviewOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "spec-keys:review",
    description:
      "Spec key review: a model reads unmapped keys, the data decides whether to map them",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[spec-keys:review] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "spec-keys:review",
      "schedule",
      runSpecKeyReview,
      specKeyReviewOutcome,
    );
    console.log(
      `[spec-keys:review] ${r.ran ? "ran" : "skipped"} - ${specKeyReviewOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
