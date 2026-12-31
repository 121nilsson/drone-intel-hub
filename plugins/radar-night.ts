import { definePlugin } from "nitro";
import { runTask } from "nitro/task";
import { needsNight } from "../src/shared/contracts/radar";

/** After the pass of catch-up.ts, which runs the job when its own hour was missed. */
const AFTER_MS = 150_000;

/**
 * Counts a radar night a few minutes after start when the newest one cannot be shown: an update that
 * changed what a night holds would leave the Radar page empty until the job's next hour. Once per
 * process, through the job, so its run is recorded and it reads its own switch.
 */
export default definePlugin(() => {
  setTimeout(() => {
    void (async () => {
      const { radarAnswer } = await import("../src/shared/infra/radar/page.server");
      if (!needsNight(await radarAnswer())) return;
      console.log("[radar:scan] no stored night can be shown; counting one now");
      await runTask("radar:scan", { payload: { atStart: true } });
    })().catch((e: unknown) => console.error("[radar:scan] the night after the start failed", e));
  }, AFTER_MS).unref?.();
});
