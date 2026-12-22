import { createServerFn } from "@tanstack/react-start";
import type { IncidentReaderStatus } from "@/shared/contracts/incidents";

/** The incident reader's state, for the Operations page. Read-only. */
export const fetchIncidentReader = createServerFn({ method: "GET" }).handler(
  async (): Promise<IncidentReaderStatus> => {
    const { incidentReaderStatus } = await import("./reader.server");
    return await incidentReaderStatus();
  },
);

/** The target id of the reader's ledger rows: a run or a check, by its time. */
const target = (d: { target: string }) => {
  if (!d || typeof d.target !== "string" || !/^(?:run|check):[\d:.TZ-]{20,30}$/.test(d.target))
    throw new Error("target must be a run of the incident reader");
  return { target: d.target };
};

/** The owner's undo of one run, from its Ledger row. */
export const undoIncidentRun = createServerFn({ method: "POST" })
  .validator(target)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackIncidents } = await import("./reader.server");
    return await takeBackIncidents(data.target);
  });

/** Puts withdrawn readings back in force, from the Ledger row that withdrew them. */
export const restoreIncidentRun = createServerFn({ method: "POST" })
  .validator(target)
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { putBackIncidents } = await import("./reader.server");
    return await putBackIncidents(data.target);
  });
