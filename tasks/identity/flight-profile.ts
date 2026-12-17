import { defineTask } from "nitro/task";
import { runFlightProfilePromotion } from "../../src/shared/infra/identity/flight-profile-promotion.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { flightProfileOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "identity:flight-profile",
    description:
      "Flight profile: set ballistic when the reports call an entry a ballistic missile, withdraw what no longer holds",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[identity:flight-profile] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "identity:flight-profile",
      "schedule",
      () => runFlightProfilePromotion(),
      flightProfileOutcome,
    );
    console.log(
      `[identity:flight-profile] ${r.ran ? "ran" : "skipped"} - ${flightProfileOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
