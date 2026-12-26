import { defineTask } from "nitro/task";
import { runPeopleFilter } from "../../src/shared/infra/media/people-filter.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { peopleFilterOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:people",
    description: "People filter: set aside stored pictures of people",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:people] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:people",
      "schedule",
      () => runPeopleFilter(),
      peopleFilterOutcome,
    );
    console.log(`[media:people] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
