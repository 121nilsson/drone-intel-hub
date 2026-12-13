import { serverServices } from "@/shared/infra/server-services.server";
import {
  PROBE_TREND_DAYS,
  PROBE_WINDOW_DAYS,
  probeProblems,
  summarizeProbes,
  type ProbeReport,
} from "./probe-strata";
import { probeCeiling, probeUsageToday } from "./probes.server";

/** The probe results as the Autonomy page and the Briefing show them. Read-only. */
export async function probeReport(now = new Date()): Promise<ProbeReport> {
  const services = serverServices();
  // The window plus the trend's week, so the tally as it stood a week ago is whole too.
  const rows = await services.probes.since(PROBE_WINDOW_DAYS + PROBE_TREND_DAYS);
  const sql = services.backend.capabilities.sql;
  return {
    summary: summarizeProbes(rows, now),
    problems: probeProblems(rows, now),
    ...(sql ? { tokens: { used: await probeUsageToday(), ceiling: probeCeiling() } } : {}),
  };
}
