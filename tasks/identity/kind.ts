import { defineTask } from "nitro/task";
import { runEntryKind } from "../../src/shared/infra/identity/entry-kind.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { entryKindOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:kind",
    description:
      "What an entry is: two blind readers from different model families set the scope of entries the reports do not settle, or retire one that is no system, once both have earned a vote for that answer on names whose kind is known",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:kind] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:kind",
      "schedule",
      () => runEntryKind(),
      entryKindOutcome,
    );
    console.log(`[identity:kind] ${r.ran ? "ran" : "skipped"} - ${entryKindOutcome(r).summary}`);
    return { result: r.reason };
  },
});
