import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runFigureKinds } from "../../src/shared/infra/verification/figure-kind.server";
import { figureKindOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "verification:kind",
    description: "What a confirmed headline figure is said of: a property, one occasion or a plan",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[verification:kind] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "verification:kind",
      "schedule",
      runFigureKinds,
      figureKindOutcome,
    );
    console.log(`[verification:kind] ${figureKindOutcome(r).summary}`);
    return { result: r.reason };
  },
});
