import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runSourceDiscovery } from "../../src/shared/infra/sources/source-discovery.server";
import { discoveryOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "sources:discover",
    description:
      "Source discovery: add a channel or outlet the archive keeps citing once a real fetch proves it usable, withdraw one that yields nothing",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[sources:discover] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "sources:discover",
      "schedule",
      () => runSourceDiscovery(),
      discoveryOutcome,
    );
    console.log(`[sources:discover] ${r.ran ? "ran" : "skipped"} - ${discoveryOutcome(r).summary}`);
    return { result: r.reason };
  },
});
