import { defineTask } from "nitro/task";
import { runImageCopies } from "../../src/shared/infra/media/image-copies.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { imageCopiesOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:copies",
    description: "Image copies: find crops of one photograph among the pictures of a system",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:copies] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:copies",
      "schedule",
      () => runImageCopies(),
      imageCopiesOutcome,
    );
    console.log(`[media:copies] ${r.ran ? "ran" : "skipped"} - ${imageCopiesOutcome(r).summary}`);
    return { result: r.reason };
  },
});
