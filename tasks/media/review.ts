import { defineTask } from "nitro/task";
import { runImageReview } from "../../src/shared/infra/media/image-review.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { imageReviewOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:review",
    description:
      "Image second reader: a vision model of another provider checks what the first said a picture resembles",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:review] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:review",
      "schedule",
      () => runImageReview(),
      imageReviewOutcome,
    );
    console.log(`[media:review] ${r.ran ? "ran" : "skipped"} - ${imageReviewOutcome(r).summary}`);
    return { result: r.reason };
  },
});
