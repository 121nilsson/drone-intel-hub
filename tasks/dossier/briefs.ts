import { defineTask } from "nitro/task";
import { runBriefRefresh } from "../../src/shared/infra/catalog/brief-refresh.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { briefsOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "dossier:briefs",
    description:
      "Dossier briefs: write the AI brief of entries whose brief is missing or whose facts changed",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[dossier:briefs] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "dossier:briefs",
      "schedule",
      () => runBriefRefresh(),
      briefsOutcome,
    );
    console.log(`[dossier:briefs] ${r.ran ? "ran" : "skipped"} - ${briefsOutcome(r).summary}`);
    return { result: r.reason };
  },
});
