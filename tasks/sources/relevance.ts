import { defineTask } from "nitro/task";
import { runRelevanceRecovery } from "../../src/shared/infra/ingest/relevance-recovery.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun, relevanceOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "sources:relevance",
    description:
      "Relevance recovery: a model reads dropped posts, a post that names a system goes back to the queue, hint terms are learned from true misses",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[sources:relevance] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "sources:relevance",
      "schedule",
      () => runRelevanceRecovery(),
      relevanceOutcome,
    );
    console.log(
      `[sources:relevance] ${r.ran ? "ran" : "skipped"} - ${relevanceOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
