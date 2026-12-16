import { budgetSummary } from "../../src/shared/infra/ai-budget.server";
import { defineTask } from "nitro/task";
import { runNotify } from "../../src/shared/infra/notify/notifier.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { notifyOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "ops:notify",
    description:
      "Tell the operator's webhook about alerts (once each, resolved when cleared) and send a daily digest of what the system decided",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[ops:notify] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    // Reconcile reset transitions even when no webhook is configured.
    await budgetSummary();
    const r = await recordTaskRun("ops:notify", "schedule", () => runNotify(), notifyOutcome);
    console.log(`[ops:notify] ${r.ran ? "ran" : "skipped"} - ${notifyOutcome(r).summary}`);
    return { result: r.reason };
  },
});
