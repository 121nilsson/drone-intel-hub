import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { runGapCollection } from "../../src/shared/infra/sources/gap-collection.server";
import { gapsOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "sources:gaps",
    description:
      "Gap collection: search the web for a missing key figure, a brief's next check or a system no kept post ever named, and store the pages that name it as ordinary posts",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[sources:gaps] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "sources:gaps",
      "schedule",
      () => runGapCollection(),
      gapsOutcome,
    );
    console.log(`[sources:gaps] ${gapsOutcome(r).summary}`);
    return { result: r.reason };
  },
});
