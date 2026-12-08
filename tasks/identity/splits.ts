import { defineTask } from "nitro/task";
import { runSplitPromotion } from "../../src/shared/infra/identity/split-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun, splitsOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:splits",
    description:
      "Split identity: split a variant's name off an entry the reports show it is a variant of, withdraw what no longer holds",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:splits] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:splits",
      "schedule",
      () => runSplitPromotion(),
      splitsOutcome,
    );
    console.log(`[identity:splits] ${r.ran ? "ran" : "skipped"} - ${splitsOutcome(r).summary}`);
    return { result: r.reason };
  },
});
