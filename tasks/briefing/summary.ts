import { defineTask } from "nitro/task";
import { runBriefingSummary } from "../../src/shared/infra/briefing-summary.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { briefingSummaryOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "briefing:summary",
    description: "Front page briefing: write the executive summary of the last seven days",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[briefing:summary] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "briefing:summary",
      "schedule",
      () => runBriefingSummary(),
      briefingSummaryOutcome,
    );
    console.log(
      `[briefing:summary] ${r.ran ? "ran" : "skipped"} - ${briefingSummaryOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
