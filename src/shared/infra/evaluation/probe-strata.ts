import { AUDIT_BUDGET, errorRateUpperBound } from "@/entities/drone/audit";
import {
  decidedStillNeeded,
  overBudgetReason,
  STRATUM_MIN,
} from "@/entities/drone/verifier-controls";
import type { OutputBudget } from "@/shared/contracts/ai-budget";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { gradedAlike } from "./probe-grade";

/**
 * What the known-answer probes say, per stratum (attribute family × language × model route).
 * Pure: the server reads the rows and the panel shows the result.
 *
 * Each check counts once, at its latest reading: probing the same post again with the same model
 * mostly repeats the answer, so counting every repeat would shrink the bound without new evidence.
 * The bound is the one-sided 95 % upper bound on how often a check comes out wrong (a false
 * figure stored, a figure or a post filed under the wrong system), against the same 5 % budget
 * the second reader's controls use. Misses are counted and shown, but carry no budget: a missed
 * figure loses a fact and files nothing false.
 *
 * The bound counts independent units, not checks: a variant of a post (post~unit, post~removal,
 * post~distractor) asks largely the same question of the same text, so a check and the same check
 * on the post's variants are one unit, wrong when any of them is. Counting them apart would
 * narrow the bound on evidence that is not new. A probe the chain failed on (kind "error") is not
 * a check and is left out of every tally.
 */

export const PROBE_WINDOW_DAYS = 30;
export const PROBE_TREND_DAYS = 7;

export type ProbeStatus = "within" | "over" | "too_few";

export interface ProbeTally {
  checks: number;
  /** Independent units behind the checks (a post and its variants asking the same): the bound's n. */
  units: number;
  /** Units with a wrong check. */
  wrongUnits: number;
  ok: number;
  missed: number;
  wrong: number;
  /** Figure checks and how many were found on the right system: the share of facts kept. */
  figures: number;
  figuresFound: number;
  /** One-sided 95 % upper bound on the wrong rate. */
  bound: number;
  status: ProbeStatus;
  /**
   * Over budget only for want of checks: the rate itself is within it (0 wrong of 30 still bounds
   * at 9.5 %). Such a stratum has not erred; it is shown as "within so far", never as failing.
   */
  short: boolean;
  /** Units still needed, at the present wrong count, before the bound can fall under the budget. */
  stillNeeded: number;
}

export interface ProbeStratum extends ProbeTally {
  family: string;
  language: string;
  route: string;
}

export interface ProbeSummary {
  windowDays: number;
  /** Distinct posts behind the checks. */
  posts: number;
  total: ProbeTally;
  /**
   * The same tally as it stood PROBE_TREND_DAYS ago, when there was one and it was graded by the
   * rules in force: after a grader change the difference would be the grader's.
   */
  previous?: ProbeTally;
  strata: ProbeStratum[];
  lastProbedAt?: string;
}

const checkKey = (r: ProbeRow) => `${r.fixtureId}|${r.kind}|${r.semantic ?? ""}|${r.expected}`;

/** The latest reading of each check probed in the window ending at `asOf`. */
export function latestChecks(
  rows: readonly ProbeRow[],
  asOf: Date,
  windowDays = PROBE_WINDOW_DAYS,
): ProbeRow[] {
  const end = asOf.getTime();
  const start = end - windowDays * 86_400_000;
  const latest = new Map<string, ProbeRow>();
  for (const r of rows) {
    const t = Date.parse(r.probedAt);
    if (t > end || t < start) continue;
    const k = checkKey(r);
    const seen = latest.get(k);
    if (!seen || Date.parse(seen.probedAt) < t) latest.set(k, r);
  }
  return [...latest.values()];
}

/** The post a fixture is, or is a variant of ("post~unit" is "post"). */
export const basePost = (fixtureId: string) => fixtureId.split("~")[0]!;

const isCheck = (r: ProbeRow) => r.kind !== "error";

const unitKey = (r: ProbeRow) =>
  `${basePost(r.fixtureId)}|${r.kind}|${r.semantic ?? ""}|${r.expected}`;

export function tally(all: readonly ProbeRow[]): ProbeTally {
  const rows = all.filter(isCheck);
  const checks = rows.length;
  const wrong = rows.filter((r) => r.result === "wrong").length;
  const missed = rows.filter((r) => r.result === "missed").length;
  const figures = rows.filter((r) => r.kind === "figure");
  const unitWrong = new Map<string, boolean>();
  for (const r of rows)
    unitWrong.set(unitKey(r), (unitWrong.get(unitKey(r)) ?? false) || r.result === "wrong");
  const units = unitWrong.size;
  const wrongUnits = [...unitWrong.values()].filter(Boolean).length;
  const bound = errorRateUpperBound(units, wrongUnits);
  const status: ProbeStatus =
    units < STRATUM_MIN ? "too_few" : bound > AUDIT_BUDGET ? "over" : "within";
  return {
    checks,
    units,
    wrongUnits,
    ok: checks - wrong - missed,
    missed,
    wrong,
    figures: figures.length,
    figuresFound: figures.filter((r) => r.result === "ok").length,
    bound,
    status,
    short: status === "over" && overBudgetReason(units, wrongUnits).kind === "short",
    stillNeeded: decidedStillNeeded(units, wrongUnits),
  };
}

/** The checks whose latest reading is not counted: how many are left out of the summary. */
export function outdatedChecks(
  rows: readonly ProbeRow[],
  counts: (row: ProbeRow) => boolean,
  now: Date,
): number {
  return latestChecks(rows, now).filter((r) => isCheck(r) && !counts(r)).length;
}

const STATUS_ORDER: Record<ProbeStatus, number> = { over: 0, within: 1, too_few: 2 };
const order = (t: ProbeTally) => (t.status === "over" && t.short ? 1 : STATUS_ORDER[t.status]);

/**
 * `all` is every stored row, those left out of the count too: when the grader last changed and when
 * a probe last ran are told from them.
 */
export function summarizeProbes(
  rows: readonly ProbeRow[],
  now: Date,
  all: readonly ProbeRow[] = rows,
): ProbeSummary {
  const current = latestChecks(rows, now);
  const before = latestChecks(rows, new Date(now.getTime() - PROBE_TREND_DAYS * 86_400_000));
  // A seed check carries no digest, so it is told by its date: one read before the last check known
  // to be graded by other rules was graded by them too.
  const otherRules = all
    .filter((r) => isCheck(r) && r.fixtureKind !== "seed" && !gradedAlike(r))
    .reduce((m, r) => Math.max(m, Date.parse(r.probedAt)), -Infinity);
  const comparable = before.every((r) => !isCheck(r) || Date.parse(r.probedAt) > otherRules);
  const groups = new Map<string, ProbeRow[]>();
  for (const r of current.filter(isCheck)) {
    const k = `${r.family}|${r.language}|${r.route}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const strata = [...groups.values()]
    .map((g) => ({
      family: g[0]!.family,
      language: g[0]!.language,
      route: g[0]!.route,
      ...tally(g),
    }))
    .sort(
      (a, b) =>
        order(a) - order(b) ||
        b.wrong - a.wrong ||
        b.checks - a.checks ||
        a.family.localeCompare(b.family),
    );
  const last = all.reduce<string | undefined>(
    (m, r) => (!m || r.probedAt > m ? r.probedAt : m),
    undefined,
  );
  return {
    windowDays: PROBE_WINDOW_DAYS,
    posts: new Set(current.filter(isCheck).map((r) => r.fixtureId)).size,
    total: tally(current),
    ...(before.length && comparable ? { previous: tally(before) } : {}),
    strata,
    ...(last ? { lastProbedAt: last } : {}),
  };
}

/** What the Autonomy page's "Known answers through the chain" panel and the Briefing read. */
export interface ProbeReport {
  summary: ProbeSummary;
  /** The latest reading of each check that did not come out ok, newest first. */
  problems: ProbeRow[];
  /** Checks in the window left out: read against an answer or a post that was changed since. */
  outdated: number;
  /** The probes' own output today and its ceiling; absent without a database. */
  output?: OutputBudget;
}

/** The checks to show under the table: wrong ones first, then failed probes, then misses, newest first. */
export function probeProblems(rows: readonly ProbeRow[], now: Date, limit = 25): ProbeRow[] {
  const rank = (r: ProbeRow) => (r.result === "wrong" ? 0 : r.result === "error" ? 1 : 2);
  const latest = latestChecks(rows, now);
  // A failure is shown only while it is the post's latest reading.
  const lastRead = new Map<string, string>();
  for (const r of latest)
    if ((lastRead.get(r.fixtureId) ?? "") < r.probedAt) lastRead.set(r.fixtureId, r.probedAt);
  return latest
    .filter((r) => r.result !== "ok")
    .filter((r) => r.kind !== "error" || lastRead.get(r.fixtureId) === r.probedAt)
    .sort((a, b) => rank(a) - rank(b) || b.probedAt.localeCompare(a.probedAt))
    .slice(0, limit);
}

/** The one-line reading for the Briefing and the Autonomy page header. */
export function probeSentence(s: ProbeSummary): string {
  const t = s.total;
  if (t.checks === 0)
    return s.lastProbedAt
      ? "No check of a known answer in force yet."
      : "No known-answer probe has run yet.";
  const found = t.figures
    ? `${Math.round((t.figuresFound / t.figures) * 100)} % of stated figures found`
    : null;
  const wrong =
    t.status === "too_few"
      ? `${t.wrong} wrong of ${t.checks} checks (too few to bound)`
      : t.short
        ? `${t.wrong} wrong of ${t.checks} checks (within budget so far; ${t.stillNeeded} more independent needed to show it)`
        : `${t.wrong} wrong of ${t.checks} checks, ${t.units} independent (bound ${(t.bound * 100).toFixed(1)} %, budget ${AUDIT_BUDGET * 100} %)`;
  const over = s.strata.filter((x) => x.status === "over" && !x.short).length;
  return [
    `Known answers, last ${s.windowDays} days, ${s.posts} posts: ${wrong}`,
    found,
    over ? `${over} ${over === 1 ? "stratum" : "strata"} over budget` : null,
  ]
    .filter(Boolean)
    .join("; ")
    .concat(".");
}
