import type { ExternalProbeTally } from "@/shared/contracts/external-answers";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { serverServices } from "@/shared/infra/server-services.server";
import { answersInForce } from "./probe-answers.server";
import {
  outdatedChecks,
  PROBE_TREND_DAYS,
  PROBE_WINDOW_DAYS,
  probeProblems,
  summarizeProbes,
  type ProbeReport,
} from "./probe-strata";
import { outputBudget } from "@/shared/infra/loop-budget.server";
import { loadProbeFixtures } from "./probes.server";

/**
 * Which rows answer a question still asked. With the answers unreadable nothing can be judged, so
 * every row counts, as it did before there was a check.
 */
async function currentAnswers(): Promise<(row: ProbeRow) => boolean> {
  const git = loadProbeFixtures();
  if (!git.length) return () => true;
  // Imported here: external-answers.server.ts reads this module's tally.
  const external = await import("./external-answers.server")
    .then((m) => m.externalProbeFixtures())
    .catch((e) => {
      console.error("[evaluation:probes] could not read the external answers for the report", e);
      return undefined;
    });
  const { counts } = answersInForce([
    ...git,
    ...(external ?? []).map((fx) => ({ ...fx, kind: "external" as const })),
  ]);
  return (r) => (!external && r.fixtureKind === "external") || counts(r);
}

/** The probe results as the Autonomy page and the Briefing show them. Read-only. */
export async function probeReport(now = new Date()): Promise<ProbeReport> {
  const services = serverServices();
  // The window plus the trend's week, so the tally as it stood a week ago is whole too.
  const all = await services.probes.since(PROBE_WINDOW_DAYS + PROBE_TREND_DAYS);
  const counts = await currentAnswers();
  const rows = all.filter(counts);
  const sql = services.backend.capabilities.sql;
  return {
    summary: summarizeProbes(rows, now),
    problems: probeProblems(rows, now),
    outdated: outdatedChecks(all, counts, now),
    ...(sql ? { output: await outputBudget("probes") } : {}),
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
