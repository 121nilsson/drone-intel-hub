import { defineTask } from "nitro/task";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { recordTaskRun } from "../../src/shared/infra/task-runs.server";
import { rejudgeCatalogue } from "../../src/shared/infra/verification/verify.server";

export default defineTask({
  meta: {
    name: "verification:rejudge",
    description: "Judge every stored figure again with the catalogue's current names",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[verification:rejudge] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const summary = (r: Awaited<ReturnType<typeof rejudgeCatalogue>>) =>
      r.ran
        ? `${r.checked} judged again, ${r.lost} no longer pass, ${r.gained} pass now${r.over ? `, ${r.over} over the nightly cap` : ""}`
        : `skipped: ${r.reason}`;
    const r = await recordTaskRun("verification:rejudge", "schedule", rejudgeCatalogue, (x) => ({
      status: !x.ran ? "skipped" : x.over ? "alert" : "ok",
      summary: summary(x),
    }));
    console.log(`[verification:rejudge] ${summary(r)}`);
    return { result: summary(r) };
  },
});
