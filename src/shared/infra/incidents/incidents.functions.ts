import { createServerFn } from "@tanstack/react-start";
import {
  INCIDENT_PERIODS,
  type IncidentOverview,
  type IncidentPeriod,
} from "@/shared/contracts/incidents";

/** The incidents of the last days, computed from what is stored. Read-only. */
export const fetchIncidents = createServerFn({ method: "GET" })
  .validator((d: { days: number }): { days: IncidentPeriod } => {
    const days = INCIDENT_PERIODS.find((p) => p === d?.days);
    if (!days) throw new Error("unknown period");
    return { days };
  })
  .handler(async ({ data }): Promise<IncidentOverview> => {
    const { incidentOverview } = await import("./incidents.server");
    return await incidentOverview(data.days);
  });
