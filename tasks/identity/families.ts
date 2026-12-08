import { defineTask } from "nitro/task";
import { runFamilyPromotion } from "../../src/shared/infra/identity/family-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { familiesOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:families",
    description:
      "Family classes: class an entry a family when its variants, its own figures and the reports say so, withdraw what no longer holds",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:families] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:families",
      "schedule",
      () => runFamilyPromotion(),
      familiesOutcome,
    );
    console.log(`[identity:families] ${r.ran ? "ran" : "skipped"} - ${familiesOutcome(r).summary}`);
    return { result: r.reason };
  },
});
