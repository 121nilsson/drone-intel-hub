import { defineTask } from "nitro/task";
import { runJunkFilter } from "../../src/shared/infra/media/junk-filter.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { junkFilterOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:junk",
    description: "Junk filter: set aside stored pictures of no use here",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:junk] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:junk",
      "schedule",
      () => runJunkFilter(),
      junkFilterOutcome,
    );
    console.log(`[media:junk] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
