import { defineTask } from "nitro/task";
import { runRetirePromotion } from "../../src/shared/infra/identity/retire-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun, retireOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:retire",
    description:
      "Retire entries whose name is not a system's by today's rules (reversibly), restore what no longer fails or gained a protection",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:retire] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:retire",
      "schedule",
      () => runRetirePromotion(),
      retireOutcome,
    );
    console.log(`[identity:retire] ${r.ran ? "ran" : "skipped"} - ${retireOutcome(r).summary}`);
    return { result: r.reason };
  },
});
