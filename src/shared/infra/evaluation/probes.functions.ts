import { createServerFn } from "@tanstack/react-start";
import type { ProbeReport } from "./probe-strata";

/** The known-answer probes, for the Autonomy page and the Briefing. Read-only. */
export const fetchProbeReport = createServerFn({ method: "GET" }).handler(
  async (): Promise<ProbeReport> => {
    const { probeReport } = await import("./probes-report.server");
    return await probeReport();
  },
);
