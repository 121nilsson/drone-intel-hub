import {
  APPLIED_WINDOW_MS,
  appliedVerdict,
  armTallies,
  barredTemplates,
  chooseTrial,
  HINT_LANGUAGES,
  hintPhase,
  hintTemplate,
  instanceId,
  MAX_APPLIED_PER_LANGUAGE,
  TRIAL_CHECKPOINTS,
  TRIAL_SHARE,
  trialStanding,
  type ArmTally,
  type HintArm,
  type HintInstance,
  type HintPost,
} from "@/entities/drone/extraction-hints";
import { attributeFamily } from "@/entities/drone/audit";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { describeShift } from "@/shared/infra/evaluation/probe-standing";
import { shiftAcross } from "@/shared/infra/evaluation/probe-standing.server";
import { readHintInstances } from "@/shared/infra/ingest/extraction-hints.server";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { admitProposal, mayAutoApply } from "@/shared/infra/proposals/admit";
import { PROBE_FINDER_ACTOR } from "@/shared/infra/proposals/model-route-apply.server";
import { stateWithoutHolds } from "@/entities/drone/verification-held";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * Extraction learns from its own verdicts (`evaluation:hints`, daily, switch `extraction_hints`).
 *
 * The extraction prompt is versioned and changed by hand. What the system can do on its own is
 * switch on one sentence of a closed set (entities/drone/extraction-hints.ts) for a language,
 * and it does so only on a comparison it ran itself: half of that language's posts get the
 * sentence, the arm is stamped on every post, and the two arms are compared on the fault the
 * sentence is for (the verifier's unit check in one attribute family, or the evidence brake
 * dropping a figure). The evidence is the system's deterministic checks on what each arm
 * produced; never an analyst's review, never the audit seed set, never a model's opinion.
 *
 * Each run, in this order: (1) an applied hint is taken back when the tenth of the posts held
 * out does better, when it has cost verified figures, or when the known-answer probes in its
 * language read worse since it was applied and nothing else has changed since; (2) a hint on
 * trial is applied when its arm fails less beyond chance at one of its checkpoints and keeps its
 * verified figures, through a `prompt` Proposal and at most the loop's cap a run, and a trial
 * that passed its last checkpoint or its 60 days without being applied is set aside, with an
 * event; (3) a language with no trial starts one for the fault the largest share of its posts
 * show. The ledger is the only state: the events are the hints.
 *
 * Limits, known and left: a unit fault is seen only on figures filed in the catalogue, so a post
 * that went to the queue counts as not showing it (the verified-figures guard is what covers a
 * hint that moves posts there); and the run reads every stamped post and every entry.
 */

export const HINTS_ACTOR = "evaluation:hints";
export const HINT_CATEGORY = "extraction_hints";
export const HINT_COLLECTION = "extraction_hints";
/** Hints applied per run at most; the loop's own record of survivals grows the cap to it. */
export const MAX_HINTS_PER_RUN = 2;

export interface HintRunReport {
  ran: boolean;
  reason: string;
  started: string[];
  applied: string[];
  withdrawn: string[];
  held: string[];
  /** Trials ended without being applied. */
  setAside: string[];
}

const skipped = (reason: string): HintRunReport => ({
  ran: false,
  reason,
  started: [],
  applied: [],
  withdrawn: [],
  held: [],
  setAside: [],
});

interface Building {
  analyzedAt: string;
  stamp: HintPost["stamp"];
  dropped: boolean;
  verified: number;
  unitFailures: Set<string>;
  failed: boolean;
}

/**
 * Every post a server extractor stamped, with how its figures fared: the evidence brake's count
 * from the post, the verified figures and the unit checks from the claims filed under it.
 */
export async function readPosts(): Promise<HintPost[]> {
  const store = await serverServices().backend.documents();
  const posts = new Map<string, Building>();
  for (const { doc } of (await store.load("dispatches")) ?? []) {
    const analysis = doc.analysis;
    if (doc.status !== "processed" || !analysis?.hints) continue;
    posts.set(doc.id, {
      analyzedAt: analysis.analyzedAt,
      stamp: analysis.hints,
      dropped: (analysis.droppedForEvidence ?? 0) > 0,
      verified: 0,
      unitFailures: new Set(),
      failed: !!analysis.hints.failed,
    });
  }
  if (!posts.size) return [];
  for (const { doc } of (await store.load("drones")) ?? [])
    for (const spec of doc.specs ?? []) {
      const family = attributeFamily(attributeSemantic(spec));
      for (const claim of spec.claims ?? []) {
        const post = claim.sourceId ? posts.get(claim.sourceId) : undefined;
        if (!post || !claim.verification) continue;
        // Without holds: a held path is not the hint's doing.
        if (stateWithoutHolds(claim.verification) === "verified") post.verified++;
        if (
          claim.verification.checks.some(
            (c) => c.kind === "unit_dimension" && c.applicable && c.verdict !== "pass",
          )
        )
          post.unitFailures.add(family);
      }
    }
  return [...posts.values()];
}

const numbers = (t: Record<HintArm, ArmTally>) => ({ hint: t.hint, control: t.control });

/**
 * Take an applied hint back: one event, which is the whole of it, since a hint files nothing and
 * the verdicts on what it produced already act per claim. False when it is not in force.
 * `actor` is who found the fault: the loop, the probes, or the nightly breaker.
 */
export async function withdrawExtractionHint(
  id: string,
  reason: string,
  actor: string = HINTS_ACTOR,
  evidence: Record<string, unknown> = {},
): Promise<boolean> {
  const instance = (await readHintInstances()).find((i) => i.id === id);
  if (!instance || hintPhase(instance, Date.now()) !== "applied") return false;
  const eventId = await recordAutonomyEvent({
    action: "extraction_hint_unapplied",
    actor,
    actorKind: "system",
    targetCollection: HINT_COLLECTION,
    targetId: id,
    category: HINT_CATEGORY,
    verdict: instance.language,
    before: { template: instance.template, language: instance.language },
    after: { pipeline: PIPELINE_VERSION, ...evidence },
    reason: `Extraction hint ${instance.template} for ${instance.language} posts withdrawn: ${reason}`,
    reversible: true,
  });
  return eventId !== null;
}

/**
 * What the probes say against a hint in force, or null. They read the hint's language only, and
 * only up to the next change that reached it (a later hint in the language, a model route applied
 * since): past that point a worse reading has two causes. A failed read is no finding.
 */
async function probeFinding(instance: HintInstance, applied: readonly HintInstance[]) {
  if (!autonomySwitchEnabled("probe_brake")) return null;
  try {
    const routes = autonomySwitchEnabled("model_route")
      ? await serverServices().modelRoutes.all()
      : [];
    const next = [
      ...applied.filter((i) => i.language === instance.language).map((i) => i.appliedAt!),
      ...routes.map((r) => r.appliedAt),
    ]
      .filter((at) => at > instance.appliedAt!)
      .sort()[0];
    const shift = await shiftAcross(instance.appliedAt!, {
      language: instance.language,
      ...(next ? { until: next } : {}),
    });
    return shift.verdict === "regressed" ? shift : null;
  } catch (e) {
    console.error(`[${HINTS_ACTOR}] could not read the probes`, e);
    return null;
  }
}

/** A trial ended without being applied: one event, so the ledger says the sentence went off. */
async function setAside(instance: HintInstance, reason: string, evidence: object) {
  return recordAutonomyEvent({
    action: "extraction_hint_set_aside",
    actor: HINTS_ACTOR,
    actorKind: "system",
    targetCollection: HINT_COLLECTION,
    targetId: instance.id,
    category: HINT_CATEGORY,
    verdict: instance.language,
    before: { template: instance.template, language: instance.language },
    after: { pipeline: PIPELINE_VERSION, ...evidence },
    reason: `Trial of extraction hint ${instance.template} on ${instance.language} posts ended without applying it: ${reason}. It is not tried again under this pipeline version.`,
    reversible: false,
  });
}

let underWay: Promise<HintRunReport> | undefined;

/** One run at a time: two at once could each start a trial for the same language. */
export function runExtractionHints(opts: { now?: Date } = {}): Promise<HintRunReport> {
  underWay ??= hintRun(opts).finally(() => {
    underWay = undefined;
  });
  return underWay;
}

async function hintRun(opts: { now?: Date }): Promise<HintRunReport> {
  if (!autonomySwitchEnabled("extraction_hints")) return skipped("switched off");
  if (!serverServices().backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.getTime();
  const report: HintRunReport = { ...skipped("ok"), ran: true };

  let instances = await readHintInstances();
  const posts = await readPosts();
  const phase = (i: HintInstance) => hintPhase(i, at);
  const name = (i: HintInstance) => `${i.template} (${i.language})`;

  // 1. What is applied is rechecked first, so a withdrawal is never starved by a new hint.
  const inForce = instances.filter((i) => phase(i) === "applied");
  for (const instance of inForce) {
    const since = Math.max(Date.parse(instance.appliedAt!), at - APPLIED_WINDOW_MS);
    const tallies = armTallies(posts, instance, since);
    const own = appliedVerdict(tallies);
    if (own) {
      if (await withdrawExtractionHint(instance.id, own.reason, HINTS_ACTOR, numbers(tallies)))
        report.withdrawn.push(`${name(instance)}: ${own.reason}`);
      continue;
    }
    const shift = await probeFinding(instance, inForce);
    if (shift) {
      const found = `known-answer probes read worse since it was applied: ${describeShift(shift)}`;
      if (
        await withdrawExtractionHint(instance.id, found, PROBE_FINDER_ACTOR, {
          paired: shift.paired,
          worse: shift.worse,
          better: shift.better,
          p: shift.p,
        })
      )
        report.withdrawn.push(`${name(instance)}: ${found}`);
    }
  }
  if (report.withdrawn.length) instances = await readHintInstances();

  // 2. A trial that has its answer is applied, within the loop's cap; one that ran out of
  // checkpoints or of time is set aside, so the ledger says when its sentence went off.
  const cap = await readLoopCap(HINTS_ACTOR, ["extraction_hint_applied"], MAX_HINTS_PER_RUN, now);
  for (const instance of instances.filter((i) => !i.appliedAt && !i.setAsideAt)) {
    const standing = trialStanding(posts, instance);
    const { tallies, verdict } = standing;
    if (phase(instance) === "set_aside") {
      const why = verdict
        ? "it had its answer but could not be applied within 60 days"
        : "60 days passed without a verdict";
      if (await setAside(instance, why, { looked: standing.looked, ...numbers(tallies) }))
        report.setAside.push(`${name(instance)}: ${why}`);
      continue;
    }
    if (!verdict) {
      const why = `its arms reached ${TRIAL_CHECKPOINTS.at(-1)} posts each without a verdict`;
      if (
        standing.exhausted &&
        (await setAside(instance, why, { looked: standing.looked, ...numbers(tallies) }))
      )
        report.setAside.push(`${name(instance)}: ${why}`);
      continue;
    }
    const applied = instances.filter(
      (i) => i.language === instance.language && phase(i) === "applied",
    ).length;
    if (report.applied.length >= cap.cap) {
      report.held.push(`${name(instance)}: cap ${cap.cap} (${cap.reason})`);
      continue;
    }
    if (applied >= MAX_APPLIED_PER_LANGUAGE) {
      report.held.push(`${name(instance)}: ${applied} hints already applied for the language`);
      continue;
    }
    const admitted = admitProposal(
      {
        kind: "prompt",
        target: `${instance.template}:${instance.language}`,
        payload: { template: instance.template, language: instance.language },
        rationale: verdict.reason,
        evidence: [{ candidateId: instance.id, source: "posts", span: verdict.reason }],
        proposedBy: "heuristic",
      },
      now,
    );
    if (!admitted.ok || !mayAutoApply(admitted.proposal)) {
      report.held.push(
        `${name(instance)}: ${admitted.ok ? `${admitted.proposal.risk} risk is not applied automatically` : admitted.reason}`,
      );
      continue;
    }
    const eventId = await recordAutonomyEvent({
      action: "extraction_hint_applied",
      actor: HINTS_ACTOR,
      actorKind: "system",
      targetCollection: HINT_COLLECTION,
      targetId: instance.id,
      category: HINT_CATEGORY,
      verdict: instance.language,
      after: {
        template: instance.template,
        language: instance.language,
        pipeline: PIPELINE_VERSION,
        proposal: admitted.proposal.id,
        p: verdict.p,
        looked: standing.looked,
        ...numbers(tallies),
      },
      reason: `Extraction hint ${instance.template} applied to ${instance.language} posts: ${verdict.reason}. Nine posts in ten get it from now on; the tenth is held out to judge it.`,
      reversible: true,
    });
    if (eventId) report.applied.push(name(instance));
  }
  if (report.applied.length || report.setAside.length) instances = await readHintInstances();

  // 3. A language with no trial starts one, for the fault most of its posts show.
  for (const language of HINT_LANGUAGES) {
    if (instances.some((i) => i.language === language && phase(i) === "trial")) continue;
    const choice = chooseTrial(
      posts,
      language,
      barredTemplates(instances, language, at, PIPELINE_VERSION),
      at,
    );
    if (!choice || !hintTemplate(choice.template)) continue;
    const id = instanceId(choice.template, language, now.toISOString());
    const eventId = await recordAutonomyEvent({
      action: "extraction_hint_trial_started",
      actor: HINTS_ACTOR,
      actorKind: "system",
      targetCollection: HINT_COLLECTION,
      targetId: id,
      category: HINT_CATEGORY,
      verdict: language,
      after: {
        template: choice.template,
        language,
        pipeline: PIPELINE_VERSION,
        posts: choice.posts,
        failing: choice.failing,
        share: TRIAL_SHARE,
      },
      reason: `Trial of extraction hint ${choice.template} on ${language} posts: ${choice.failing} of ${choice.posts} posts read in the last 30 days show the fault it is for. Half the posts get the hint; it is applied only if that half does better.`,
      reversible: true,
    });
    if (eventId) report.started.push(`${choice.template} (${language})`);
  }

  report.reason = `${posts.length} stamped post(s) read`;
  return report;
}
