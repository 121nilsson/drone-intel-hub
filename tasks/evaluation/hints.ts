import { defineTask } from "nitro/task";
import { runExtractionHints } from "../../src/shared/infra/autonomy/extraction-hint-loop.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { hintsOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "evaluation:hints",
    description:
      "Extraction hints: compare the posts that got a hint with those that did not, apply a hint that helps, withdraw one that stopped helping, start the next trial",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[evaluation:hints] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "evaluation:hints",
      "schedule",
      () => runExtractionHints(),
      hintsOutcome,
    );
    console.log(`[evaluation:hints] ${r.ran ? "ran" : "skipped"} - ${hintsOutcome(r).summary}`);
    return { result: r.reason };
  },
});
