import { defineTask } from "nitro/task";
import { runMakerQuotes } from "../../src/shared/infra/identity/maker-quotes.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { makerQuotesOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:maker-quotes",
    description:
      "Maker quotes: find the sentence in a stored post that says who makes a system, withdraw what no longer holds",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:maker-quotes] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:maker-quotes",
      "schedule",
      () => runMakerQuotes(),
      makerQuotesOutcome,
    );
    console.log(
      `[identity:maker-quotes] ${r.ran ? "ran" : "skipped"} - ${makerQuotesOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
