import type { Candidate, Drone, Extraction } from "@/entities/drone/types";
import type { IntelExtractor } from "@/shared/contracts/ai";
import type { RuleKind } from "@/shared/contracts/rules";
import type { DecisionActor, DecisionKind } from "@/shared/contracts/rules-repo";
import { yieldToEventLoop } from "@/shared/infra/event-loop";
import { RULE_RISK } from "@/shared/infra/proposals/rule-applier";
import { normalizeExtraction } from "@/entities/normalization/apply";
import {
  compareSpecs,
  comparableSpecs,
  coverageOf,
  mergeCoverage,
  namesOf,
  verifiedReference,
  verifiedVerdicts,
  type Norm,
  type ReferenceCoverage,
} from "./evaluation";
import type { SandboxResult } from "./sandbox";

/**
 * Phase 3 policy: shadow scoring, trust calibration, auto-promotion and the circuit breaker.
 * READ-ONLY and pure like the rest of the slice; the server owns state and the clock.
 * (EVALUATION_FULL_AUTOMATION §3.5 and §4.)
 */

export interface ShadowMetrics {
  /** New candidates the shadow rule has been run against. */
  evaluated: number;
  /** Candidates where the rule changed the output. */
  hits: number;
  /** Hits that agreed better with the AI-judged reference than the active rules did. */
  concordant: number;
  /** Hits that agreed worse. */
  conflicts: number;
  startedAt: string;
  /** createdAt of the newest candidate already scored; only later ones count. */
  watermark: string;
  /** Reference coverage accumulated over every candidate scored so far (plan §4.4). */
  reference?: ReferenceCoverage;
}

export const newShadowMetrics = (now: string): ShadowMetrics => ({
  evaluated: 0,
  hits: 0,
  concordant: 0,
  conflicts: 0,
  startedAt: now,
  watermark: now,
});

/**
 * How well one extraction agrees with the verified reference: confirmed claims and names minus
 * unconfirmed ones. Only the difference between two runs on the same text is meaningful.
 * `refSpecs` is the verified reference, with analyst verdicts applied, when the caller has them.
 */
export function agreementScore(
  heur: Extraction,
  ref: Extraction,
  refSpecs: Norm[] = comparableSpecs(ref),
): number {
  const cmp = compareSpecs(comparableSpecs(heur), refSpecs);
  const specs =
    cmp.pairs.length - cmp.falsePositives.length - cmp.rejected.length - cmp.wrongKeys.length;
  const refNames = new Set(namesOf(ref));
  const names = namesOf(heur).reduce((n, x) => n + (refNames.has(x) ? 1 : -1), 0);
  return specs + names;
}

/**
 * Score a shadow rule on candidates it has not seen. `candidates` may be in any order; only
 * those created after the watermark count, oldest first, at most `max` per step, so a large
 * backlog drains over several runs. `mayDiffer`, asked once the active rules have read a text, says
 * whether the shadow rule can read it another way: if not, it is scored as unchanged without a reading.
 */
export async function shadowStep(
  metrics: ShadowMetrics,
  candidates: readonly Candidate[],
  catalog: Drone[],
  active: IntelExtractor,
  shadow: IntelExtractor,
  mayDiffer: (raw: string) => boolean = () => true,
  max = 200,
): Promise<ShadowMetrics> {
  const fresh = candidates
    .filter(
      (c) =>
        c.createdAt > metrics.watermark &&
        (c.raw?.trim().length ?? 0) >= 50 &&
        c.status !== "discarded",
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, max);
  const next = { ...metrics };
  const verdicts = verifiedVerdicts(catalog);
  for (const c of fresh) {
    await yieldToEventLoop();
    const read = await active.extract(c.raw, catalog);
    next.evaluated++;
    next.watermark = c.createdAt;
    const ref = verifiedReference(c, verdicts);
    next.reference = mergeCoverage(next.reference ?? coverageOf([]), coverageOf(ref));
    if (!mayDiffer(c.raw)) continue;
    // One reading can take half a second, so the two do not share a turn.
    await yieldToEventLoop();
    const a = normalizeExtraction(read).extraction;
    const s = normalizeExtraction(await shadow.extract(c.raw, catalog)).extraction;
    const before = agreementScore(a, c.extraction, ref);
    const after = agreementScore(s, c.extraction, ref);
    const changed =
      before !== after ||
      JSON.stringify(comparableSpecs(a).map((x) => [x.key, x.value])) !==
        JSON.stringify(comparableSpecs(s).map((x) => [x.key, x.value])) ||
      namesOf(a).join() !== namesOf(s).join();
    if (!changed) continue;
    next.hits++;
    if (after > before) next.concordant++;
    else if (after < before) next.conflicts++;
  }
  return next;
}

// The decision vocabulary is part of the rules port (contracts/rules-repo.ts); re-exported here
// so the policy code and its importers keep their path.
export type { DecisionKind, DecisionActor };

export interface RuleDecision {
  category: string;
  origin: string;
  decision: DecisionKind;
  actor: DecisionActor;
  /** The rule the decision is about; needed to tell whether an auto-activation survived. */
  ruleId?: string;
  /** ISO time the decision was recorded. */
  decidedAt?: string;
}

/** Trust is earned per category: one rule kind aimed at one key ("add_cue:range"). */
export const ruleCategory = (kind: string, targetKey: string | null | undefined) =>
  `${kind}:${targetKey ?? "*"}`;

export interface Trust {
  score: number;
  /** Settled decisions: survivals, analyst verdicts and quarantines. */
  decisions: number;
  /** Automatic activations still inside their survival window, not yet counted either way. */
  pending: number;
}

/** Days an automatically activated rule must stay live, unquarantined, to count in its favour. */
export const SURVIVAL_DAYS = 7;

/**
 * How well a category's rules have held up, from its own record. No person has to vouch: an
 * automatically activated rule that stays live for SURVIVAL_DAYS without the circuit breaker or
 * an analyst pulling it counts for the category, and a quarantine or an analyst's rejection
 * counts against it. An analyst's activation still counts for it. An activation inside its window
 * is pending, never a pass, so a rule cannot vouch for itself the moment it goes live.
 */
export function trustScores(
  decisions: readonly RuleDecision[],
  now: Date = new Date(),
): Record<string, Trust> {
  const tally = new Map<string, Trust>();
  const of = (k: string) => {
    let t = tally.get(k);
    if (!t) tally.set(k, (t = { score: 0, decisions: 0, pending: 0 }));
    return t;
  };
  const pos = new Map<string, number>();
  const lastAuto = new Map<string, RuleDecision>();
  const lastPull = new Map<string, string>();
  for (const d of decisions) {
    if (d.origin !== "autonomous_sandbox") continue;
    if (d.actor === "analyst" && d.decision === "activated") {
      of(d.category).decisions++;
      pos.set(d.category, (pos.get(d.category) ?? 0) + 1);
    } else if (
      d.decision === "quarantined" ||
      (d.actor === "analyst" && d.decision === "rejected")
    ) {
      of(d.category).decisions++;
      if (d.ruleId && d.decidedAt && d.decidedAt > (lastPull.get(d.ruleId) ?? ""))
        lastPull.set(d.ruleId, d.decidedAt);
    } else if (d.decision === "auto_activated" && d.ruleId && d.decidedAt) {
      const prev = lastAuto.get(d.ruleId);
      if (!prev || d.decidedAt > prev.decidedAt!) lastAuto.set(d.ruleId, d);
    }
  }
  for (const [ruleId, d] of lastAuto) {
    // Pulled after it went live: the quarantine or rejection already counted against it.
    if ((lastPull.get(ruleId) ?? "") >= d.decidedAt!) continue;
    const days = (now.getTime() - Date.parse(d.decidedAt!)) / 86_400_000;
    const t = of(d.category);
    if (days >= SURVIVAL_DAYS) {
      t.decisions++;
      pos.set(d.category, (pos.get(d.category) ?? 0) + 1);
    } else t.pending++;
  }
  for (const [k, t] of tally) t.score = t.decisions ? (pos.get(k) ?? 0) / t.decisions : 0;
  return Object.fromEntries(tally);
}

export const PROMOTION_POLICY = {
  minShadowHours: 48,
  minHits: 5,
  minPrecision: 0.95,
  minTrust: 0.95,
  /** Settled decisions before a category's score is read; below it, one unproven rule at a time. */
  minTrackRecord: 5,
  maxAutoPerDay: 2,
} as const;

export interface PromotionInput {
  origin: string;
  metrics: ShadowMetrics;
  trust: Trust | undefined;
  autoActivatedLast24h: number;
  now: Date;
}

/**
 * Whether a shadow rule may go live without a click. Every condition must hold; the reasons
 * list says which ones do not, so the UI can show how far a rule is from promotion. A fresh
 * sandbox pass is still required at activation time - this verdict never activates by itself.
 *
 * No analyst decision is required. A category with a short record may have one unproven rule
 * live at a time; once its record is long enough, its survival rate must stay at minTrust. The
 * circuit breaker and the replay after quarantine are what take a bad rule back.
 */
export function promotionVerdict(
  p: PromotionInput,
  policy = PROMOTION_POLICY,
): { promote: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const m = p.metrics;
  if (p.origin !== "autonomous_sandbox") reasons.push("analyst rules are activated by hand");
  const hours = (p.now.getTime() - Date.parse(m.startedAt)) / 3_600_000;
  if (!(hours >= policy.minShadowHours))
    reasons.push(`shadow ${Math.max(0, hours).toFixed(0)}/${policy.minShadowHours} h`);
  if (m.hits < policy.minHits) reasons.push(`hits ${m.hits}/${policy.minHits}`);
  if (m.conflicts > 0) reasons.push(`${m.conflicts} conflict(s) in shadow`);
  const decided = m.concordant + m.conflicts;
  const precision = decided ? m.concordant / decided : 0;
  if (precision < policy.minPrecision)
    reasons.push(
      `shadow precision ${(precision * 100).toFixed(0)}% < ${policy.minPrecision * 100}%`,
    );
  const t = p.trust ?? { score: 0, decisions: 0, pending: 0 };
  if (t.decisions < policy.minTrackRecord) {
    if (t.pending > 0)
      reasons.push(
        `track record ${t.decisions}/${policy.minTrackRecord}: one unproven rule already live`,
      );
  } else if (t.score < policy.minTrust)
    reasons.push(`survival ${(t.score * 100).toFixed(0)}% < ${policy.minTrust * 100}%`);
  if (p.autoActivatedLast24h >= policy.maxAutoPerDay)
    reasons.push(`daily cap ${policy.maxAutoPerDay} auto-activations reached`);
  return { promote: reasons.length === 0, reasons };
}

/** Tolerance before recently activated rules are blamed (EVALUATION_FULL_AUTOMATION §4). */
export const BREAKER_F1_DROP = 0.02;

/**
 * Circuit breaker verdict for "all active rules" vs "active minus the last day's": unlike a
 * day-over-day F1 diff, both runs see the same fresh sample, so data drift cannot trip it and a
 * bad rule cannot hide behind an easier day.
 */
export function breakerTrips(r: SandboxResult): { trips: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (r.regressions.length) reasons.push(`${r.regressions.length} fixture(s) regress`);
  for (const k of ["spec", "name", "matchId"] as const) {
    const d = r.after[k].f1 - r.before[k].f1;
    if (d < -BREAKER_F1_DROP) reasons.push(`${k} F1 ${d.toFixed(3)}`);
  }
  return { trips: reasons.length > 0, reasons };
}

/** Days a breaker-quarantined generated rule stays out of the engine before probation. */
export const PROBATION_AFTER_DAYS = 7;

/** One of a rule's own rule_decisions rows, reduced to what probation needs. */
export interface ProbationDecision {
  decision: DecisionKind;
  actor: DecisionActor;
  /** ISO time the decision was recorded. */
  decidedAt: string;
}

/**
 * Whether a quarantined rule may return to shadow. Probation only re-opens the shadow queue: the
 * rule must still earn promotion through shadow scoring and promotionVerdict. Only the circuit
 * breaker's single quarantine qualifies - an analyst's quarantine is a verdict automation does
 * not overturn, and a rule quarantined twice has failed its probation. High-risk kinds (aliases,
 * stopwords) never come back unattended. `decisions` are this rule's own rows only.
 */
export function probationDue(
  rule: { kind: string; origin: string; status: string },
  decisions: readonly ProbationDecision[],
  now: Date,
): boolean {
  if (rule.status !== "quarantined" || rule.origin !== "autonomous_sandbox") return false;
  if (!Object.hasOwn(RULE_RISK, rule.kind)) return false;
  if (RULE_RISK[rule.kind as RuleKind] === "high") return false;
  const quarantines = decisions.filter((d) => d.decision === "quarantined");
  if (quarantines.length !== 1) return false;
  const only = quarantines[0]!;
  if (only.actor !== "circuit_breaker") return false;
  const days = (now.getTime() - Date.parse(only.decidedAt)) / 86_400_000;
  return days >= PROBATION_AFTER_DAYS;
}
