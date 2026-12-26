import { defineTask } from "nitro/task";
import { runPeopleFilterTraining } from "../../src/shared/infra/media/people-filter-training.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import {
  peopleFilterTrainingOutcome,
  recordTaskRun,
} from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:people-train",
    description: "People filter: train a new version on new answers",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:people-train] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:people-train",
      "schedule",
      () => runPeopleFilterTraining(),
      peopleFilterTrainingOutcome,
    );
    console.log(`[media:people-train] ${r.ran ? "ran" : "skipped"} - ${r.reason}`);
    return { result: r.reason };
  },
});
