import type { ExternalProbeTally } from "@/shared/contracts/external-answers";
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

/**
 * What the probes made of the external answers in force (`ids`): the latest reading of each check
 * in the probe window. Read-only; the Autonomy page's external-answers panel shows it.
 */
export async function externalProbeTally(ids: ReadonlySet<string>): Promise<ExternalProbeTally> {
  const tally: ExternalProbeTally = { checks: 0, ok: 0, missed: 0, wrong: 0, posts: 0 };
  const seen = new Set<string>();
  const posts = new Set<string>();
  // Rows come newest first, so the first reading of a check is its latest.
  for (const r of await serverServices().probes.since(PROBE_WINDOW_DAYS)) {
    if (r.fixtureKind !== "external" || r.kind === "error" || !ids.has(r.fixtureId)) continue;
    const key = `${r.fixtureId}|${r.kind}|${r.semantic ?? ""}|${r.expected}`;
    if (seen.has(key)) continue;
    seen.add(key);
    posts.add(r.fixtureId);
    tally.checks++;
    if (r.result === "ok") tally.ok++;
    else if (r.result === "missed") tally.missed++;
    else if (r.result === "wrong") tally.wrong++;
  }
  tally.posts = posts.size;
  return tally;
}
