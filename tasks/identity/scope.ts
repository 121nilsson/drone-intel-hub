import { defineTask } from "nitro/task";
import { runScopePromotion } from "../../src/shared/infra/identity/scope-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { scopeOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:scope",
    description:
      "Scope of entries: set unmanned, counter-UAS or other when the reports describe an entry so, withdraw what no longer holds",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:scope] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:scope",
      "schedule",
      () => runScopePromotion(),
      scopeOutcome,
    );
    console.log(`[identity:scope] ${r.ran ? "ran" : "skipped"} - ${scopeOutcome(r).summary}`);
    return { result: r.reason };
  },
});
