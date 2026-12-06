import { defineTask } from "nitro/task";
import { runAliasPromotion } from "../../src/shared/infra/identity/alias-promotion.server";
import { runSpecKeyHealing } from "../../src/shared/infra/identity/spec-key-healing.server";
import { runRelationPromotion } from "../../src/shared/infra/identity/relation-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { aliasesOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:aliases",
    description:
      "Alias identity: approve what the archive supports, withdraw what it no longer does",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:aliases] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:aliases",
      "schedule",
      async () => ({
        ...(await runAliasPromotion()),
        relations: await runRelationPromotion(),
        specKeys: await runSpecKeyHealing(),
      }),
      aliasesOutcome,
    );
    console.log(`[identity:aliases] ${r.ran ? "ran" : "skipped"} - ${aliasesOutcome(r).summary}`);
    return { result: r.reason };
  },
});
