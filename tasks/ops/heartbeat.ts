import { defineTask } from "nitro/task";
import { heartbeatUrl } from "../../src/shared/infra/ops/env.server";
import { runHeartbeat } from "../../src/shared/infra/ops/heartbeat.server";
import { heartbeatOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "ops:heartbeat",
    description:
      "Ping the operator's outside watcher (HEARTBEAT_URL) while the server and its database are healthy",
  },
  async run() {
    // Unset is the default: say nothing rather than log a skip every ten minutes.
    if (!heartbeatUrl()) return { result: "skipped: HEARTBEAT_URL is not set" };
    const r = await recordTaskRun(
      "ops:heartbeat",
      "schedule",
      () => runHeartbeat(),
      heartbeatOutcome,
    );
    if (!r.pinged) console.log(`[ops:heartbeat] ${r.reason}`);
    return { result: r.reason };
  },
});
