import { defineTask } from "nitro/task";
import { runProbes } from "../../src/shared/infra/evaluation/probes.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { probeOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "evaluation:probes",
    description:
      "Posts with known answers through the production chain, graded; writes only probe_results",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[evaluation:probes] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun("evaluation:probes", "schedule", () => runProbes(), probeOutcome);
    console.log(`[evaluation:probes] ${probeOutcome(r).summary}`);
    return { result: r.reason };
  },
});
