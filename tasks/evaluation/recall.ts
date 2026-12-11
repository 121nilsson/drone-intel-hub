import { defineTask } from "nitro/task";
import { runRecall } from "../../src/shared/infra/evaluation/recall.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recallOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "evaluation:recall",
    description:
      "Recall of the catalogue against the Wikidata reference; changes no catalogue data",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[evaluation:recall] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "evaluation:recall",
      "schedule",
      () => runRecall(),
      recallOutcome,
    );
    console.log(`[evaluation:recall] ${recallOutcome(r).summary}`);
    return { result: r.reason };
  },
});
