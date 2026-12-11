import { defineTask } from "nitro/task";
import { runImageReading } from "../../src/shared/infra/media/image-reading.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { imageReadingOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "media:read",
    description:
      "Image reading: a vision model reads stored pictures, the text it read joins the posts that carry them",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[media:read] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "media:read",
      "schedule",
      async () => {
        const reading = await runImageReading();
        // The reader's controls follow the reading; their failure never fails the reading's result.
        try {
          const { runReaderControls } =
            await import("../../src/shared/infra/media/reader-controls.server");
          const c = await runReaderControls();
          console.log(
            `[media:read] controls: ${c.ran ? `${c.decided} decided, ${c.errors} wrong` : c.reason}`,
          );
        } catch (e) {
          console.error("[media:read] reader controls failed", e);
        }
        return reading;
      },
      imageReadingOutcome,
    );
    console.log(`[media:read] ${r.ran ? "ran" : "skipped"} - ${imageReadingOutcome(r).summary}`);
    return { result: r.reason };
  },
});
