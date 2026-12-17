import { defineTask } from "nitro/task";
import { sampleAnalytics } from "../../src/shared/infra/analytics/sampler.server";
import { recordTaskRun, ranOutcome } from "../../src/shared/infra/task-runs.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
export default defineTask({
  meta: { name: "ops:analytics", description: "Record hourly Analytics observations" },
  async run() {
    if (!serverServices().analytics) return { result: "no database" };
    await ensureMigrated();
    const r = await recordTaskRun("ops:analytics", "schedule", () => sampleAnalytics(), ranOutcome);
    return { result: r.reason };
  },
});
