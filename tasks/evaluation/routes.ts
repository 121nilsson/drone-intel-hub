import { defineTask } from "nitro/task";
import { runModelRouting } from "../../src/shared/infra/autonomy/model-route-loop.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun, routesOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "evaluation:routes",
    description:
      "Model routing: choose which configured provider and model extraction tries first from what each verifies and costs, withdraw a route that stopped holding",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[evaluation:routes] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "evaluation:routes",
      "schedule",
      () => runModelRouting(),
      routesOutcome,
    );
    console.log(`[evaluation:routes] ${r.ran ? "ran" : "skipped"} - ${routesOutcome(r).summary}`);
    return { result: r.reason };
  },
});
