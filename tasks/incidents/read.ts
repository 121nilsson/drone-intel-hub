import { defineTask } from "nitro/task";
import { runIncidentReading } from "../../src/shared/infra/incidents/reader.server";
import { ensureMigrated } from "../../src/shared/infra/postgres/migrate.server";
import { serverServices } from "../../src/shared/infra/server-services.server";
import { incidentReadingOutcome, recordTaskRun } from "../../src/shared/infra/task-runs.server";

export default defineTask({
  meta: {
    name: "incidents:read",
    description:
      "Incident reading: a model copies the strikes, shootdowns, sightings and captures out of posts that name no catalogued system",
  },
  async run() {
    if (!serverServices().backend.capabilities.sql) {
      console.log("[incidents:read] skipped - no database configured");
      return { result: "skipped: no database configured" };
    }
    await ensureMigrated();
    const r = await recordTaskRun(
      "incidents:read",
      "schedule",
      () => runIncidentReading(),
      incidentReadingOutcome,
    );
    console.log(
      `[incidents:read] ${r.ran ? "ran" : "skipped"} - ${incidentReadingOutcome(r).summary}`,
    );
    return { result: r.reason };
  },
});
