import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runTaxonomyHealing } from "../../src/shared/infra/taxonomy/taxonomy-healing.server";
import { recordTaskRun, taxonomyOutcome } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "taxonomy:review",
    description:
      "Taxonomy: map what the reports settle, withdraw what they no longer do, set aside what cannot resolve",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[taxonomy:review] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "taxonomy:review",
      "schedule",
      () => runTaxonomyHealing(),
      taxonomyOutcome,
    );
    console.log(`[taxonomy:review] ${r.ran ? "ran" : "skipped"} - ${taxonomyOutcome(r).summary}`);
    return { result: r.reason };
  },
});
