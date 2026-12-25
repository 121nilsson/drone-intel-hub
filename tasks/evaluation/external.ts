import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runExternalAnswers } from "../../src/shared/infra/evaluation/external-answers.server";
import { externalOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "evaluation:external",
    description:
      "External answers: catalogue figures Wikidata also states become known answers for the probes",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[evaluation:external] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "evaluation:external",
      "schedule",
      () => runExternalAnswers(),
      externalOutcome,
    );
    console.log(`[evaluation:external] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
