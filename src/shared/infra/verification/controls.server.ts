import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { cleanReading } from "@/entities/drone/claim-reading";
import type { Drone, StoredEntailmentVerdict } from "@/entities/drone/types";
import { readerOpposes } from "@/entities/drone/entailment-verdict";
import {
  ENTAILMENT_VERSION,
  entailmentPrompt,
  entailmentQuestion,
  extractorModels,
  independentReader,
  readEntailmentReply,
  type EntailmentQuestion,
  type ReaderOption,
} from "@/entities/drone/entailment";
import {
  alteredControlValue,
  controlCandidates,
  controlNeeds,
  controlStrata,
  kindsLeft,
  planControls,
  supportedCandidates,
  waitingByStratum,
  summarizeControls,
  summarizeTrueControls,
  summarizeWrongSystemControls,
  wrongSystemFor,
  type ControlCandidate,
  type ControlKind,
} from "@/entities/drone/verifier-controls";
import {
  planRealErrors,
  REAL_ERROR_ENOUGH,
  REAL_ERROR_KINDS,
  summarizeRealErrors,
  type RealErrorKind,
} from "@/entities/drone/real-error-controls";
import type { VerifierControlRun, VerifierControlsStatus } from "@/shared/contracts/verification";
import type { StoredControlKind } from "@/shared/contracts/verification-repo";
import { parseModelJson } from "@/shared/infra/model-json";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import {
  CHARS_PER_TOKEN,
  ask,
  readerOptions,
  recordUsage,
} from "@/shared/infra/verification/entailment.server";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { askKnownAnswers } from "@/shared/infra/verification/reader-hold.server";

/**
 * The verifier controls (migrations/025, 032): the second reader is shown claims whose answer is
 * known by construction and the answers are stored, so its error rates are measured without a
 * person. Three kinds, each through the real question builder:
 *  - altered: a verified claim, or an uncertain one the reader supported, with a figure its post
 *    does not contain; "supported" is a false support;
 *  - true: a verified claim as it is; "contradicted" is a false objection;
 *  - wrong system: a verified claim asked about another system the post does not name;
 *    "supported" is a false support of the identity kind.
 * Strata where a support vote would confirm claims now come first and are asked what that vote lacks;
 * after them each pick takes the kind with the fewest answers in its own family and language, the
 * strata furthest from a decision first (`planControls`). A claim has at
 * most one control of each kind per entailment version (migration 037): the same claim may be an
 * altered, a true and a wrong-system control, never the same kind twice.
 *
 * After those, a few controls shaped like the errors real claims have (real-error-controls.ts). They
 * are stored under kinds of their own and move no vote. Between the two come the known answers
 * (known-answers.ts), which decide whether a reader may hold a verified value (reader-hold.server.ts).
 *
 * Measured only. Nothing here writes to the catalogue, and nothing here reads the audit seed set
 * (verification_audit). The reader, its prompt, its provider order and its daily ceiling are the
 * second reader's own (entailment.server.ts), so a control costs what a real question costs.
 */

/**
 * Controls asked per hourly run. A control costs about 3.5 thousand input tokens, so 20 an hour is
 * under 2 million a day against a 5 million ceiling the reader shares; the run stops at the
 * ceiling itself. It was 10, which a pool of one claim a run never reached.
 */
const CONTROLS_PER_RUN = 20;

/**
 * Real-error controls per run, after the ones a vote waits for and on top of them: at the most 120
 * a day, until each kind has REAL_ERROR_ENOUGH answers or its verified claims have run out.
 */
const REAL_ERRORS_PER_RUN = 5;

/**
 * The part of the readers' output for the day after which no real-error control is asked. What
 * they used until then still counts, so on a day that uses it all the vote's controls and the
 * second reader have that much less.
 */
const REAL_ERROR_CEILING_SHARE = 0.5;

/** One control as it is asked and stored. */
interface ControlPick {
  kind: StoredControlKind;
  candidate: ControlCandidate;
  /** The post as the reader is shown it. */
  text: string;
  question: EntailmentQuestion;
  /** The family the answer is counted under. */
  family: string;
  askedDroneId: string | null;
  askedAttribute: string | null;
  /** What the answer adds to the run's own counts. */
  tally: (verdict: StoredEntailmentVerdict) => void;
}

/** The real-error controls of one run, on posts the run has not asked another control about. */
async function realErrorPicks(
  drones: readonly Drone[],
  options: readonly ReaderOption[],
  asked: readonly ControlPick[],
  tally: ControlPick["tally"],
): Promise<ControlPick[]> {
  const { verification } = serverServices();
  const askedAs = async (kind: RealErrorKind) =>
    new Set(await verification.askedClaimIds(ENTAILMENT_VERSION, kind));
  const already = {
    wrong_attribute: await askedAs("wrong_attribute"),
    named_system: await askedAs("named_system"),
    one_off: await askedAs("one_off"),
  };
  if (REAL_ERROR_KINDS.every((k) => already[k].size >= REAL_ERROR_ENOUGH)) return [];
  const verified = controlCandidates(drones, new Set());
  if (!verified.length) return [];
  const rows = await verification.postTexts([...new Set(verified.map((c) => c.claim.sourceId))]);
  const texts = new Map(rows.flatMap((r) => (r.text ? [[r.id, r.text] as const] : [])));
  return planRealErrors({
    // A claim every configured reader extracted has nobody to answer for it.
    candidates: controlCandidates(drones, new Set(), texts).filter((c) =>
      independentReader(options, new Set(extractorModels(c.claim))),
    ),
    drones,
    texts,
    asked: already,
    usedPosts: new Set(asked.map((p) => p.candidate.claim.sourceId)),
    turn: Math.floor(Date.now() / 3_600_000),
    limit: REAL_ERRORS_PER_RUN,
  }).map(({ candidate, question: q }) => ({
    kind: q.kind,
    candidate,
    text: q.text,
    question: entailmentQuestion(
      "1",
      q.system,
      { ...candidate.spec, label: q.attribute },
      candidate.claim,
      q.value,
    ),
    family: q.family,
    askedDroneId: q.system.id === candidate.drone.id ? null : q.system.id,
    askedAttribute: q.attribute === candidate.spec.label ? null : q.attribute,
    tally,
  }));
}

/**
 * One hourly run: up to CONTROLS_PER_RUN controls, one per post, newest posts first. Returns at
 * once, with the reason, when the switch is off or there is no database.
 */
export async function runVerifierControls(): Promise<VerifierControlRun> {
  const empty = {
    asked: 0,
    supported: 0,
    unsupported: 0,
    uncertain: 0,
    falseSupports: 0,
    falseObjections: 0,
  };
  const byKind = (): Record<ControlKind, number> => ({ altered: 0, true: 0, wrong_system: 0 });
  const tokens = { input: 0, output: 0 };
  const { backend, verification } = serverServices();
  if (!backend.capabilities.sql)
    return {
      ran: false,
      reason: "no database configured",
      ...empty,
      byKind: byKind(),
      realErrors: { asked: 0, supported: 0 },
      knownAnswers: { asked: 0, contradicted: 0 },
      tokens,
    };
  if (!autonomySwitchEnabled("ai_verifier"))
    return {
      ran: false,
      reason: "AI_VERIFIER=off",
      ...empty,
      byKind: byKind(),
      realErrors: { asked: 0, supported: 0 },
      knownAnswers: { asked: 0, contradicted: 0 },
      tokens,
    };
  let options = readerOptions();
  if (!options.length)
    return {
      ran: false,
      reason: "no AI provider configured",
      ...empty,
      byKind: byKind(),
      realErrors: { asked: 0, supported: 0 },
      knownAnswers: { asked: 0, contradicted: 0 },
      tokens,
    };

  const drones = new LocalDroneRepository();
  await drones.attach(await backend.documents());
  // Which claims already carry a control of each kind: a claim is drawn again only as a kind it
  // has not been asked as.
  const asked = {
    altered: new Set(await verification.askedClaimIds(ENTAILMENT_VERSION, "altered")),
    wrong_system: new Set(await verification.askedClaimIds(ENTAILMENT_VERSION, "wrong_system")),
    true: new Set(await verification.askedClaimIds(ENTAILMENT_VERSION, "true")),
  };
  const all = drones.list();
  // Verified claims for every kind, and for an altered figure also the uncertain ones the reader
  // supported.
  const drawable = (texts?: ReadonlyMap<string, string>) =>
    [
      ...controlCandidates(all, new Set(), texts),
      ...supportedCandidates(all, new Set(), texts),
    ].filter((c) => kindsLeft(c, asked).length > 0);

  // The language of a candidate reads its post, so the posts are loaded first: once to find the
  // posts the candidates come from, then the candidates again with those texts in hand.
  const sourceIds = [...new Set(drawable().map((c) => c.claim.sourceId))];
  const posts = new Map(
    sourceIds.length
      ? (await verification.postTexts(sourceIds)).flatMap((r) =>
          r.text ? [[r.id, { text: r.text, at: +r.created_at }] as const] : [],
        )
      : [],
  );
  const texts = new Map([...posts].map(([id, p]) => [id, p.text]));
  const candidates = drawable(texts).filter((c) => posts.has(c.claim.sourceId));

  // At most one control per post, in the order planControls explains.
  const rows = await verification.controlVerdicts(ENTAILMENT_VERSION);
  const answered = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.family ?? ""}|${r.language ?? ""}|${r.kind ?? "altered"}`;
    answered.set(k, (answered.get(k) ?? 0) + 1);
  }
  const forVotes = planControls({
    candidates,
    asked,
    answered,
    needs: controlNeeds(rows),
    // Where a vote would confirm the most claims; a claim whose post was not loaded is placed
    // by its own quote, as the candidates are.
    waiting: waitingByStratum(all, texts),
    postAt: (id) => posts.get(id)?.at ?? 0,
    limit: CONTROLS_PER_RUN,
    feasible: (c, kind) =>
      kind === "altered"
        ? !!alteredControlValue(c.spec, c.claim, posts.get(c.claim.sourceId)!.text)
        : kind === "wrong_system"
          ? !!wrongSystemFor(c, all, posts.get(c.claim.sourceId)!.text)
          : true,
  });

  const counts = { ...empty };
  const kinds = byKind();
  const realErrors = { asked: 0, supported: 0 };
  const knownAnswers = { asked: 0, contradicted: 0 };
  // The same question a real one is: an altered control changes the value, a wrong-system
  // control the system, and a true control nothing.
  const picks = forVotes.map(({ candidate, kind }): ControlPick => {
    const text = posts.get(candidate.claim.sourceId)!.text;
    const system =
      kind === "wrong_system" ? wrongSystemFor(candidate, all, text)! : candidate.drone;
    return {
      kind,
      candidate,
      text,
      question: entailmentQuestion(
        "1",
        system,
        candidate.spec,
        candidate.claim,
        kind === "altered" ? alteredControlValue(candidate.spec, candidate.claim, text) : undefined,
      ),
      family: candidate.family,
      askedDroneId: kind === "wrong_system" ? system.id : null,
      askedAttribute: null,
      tally: (verdict) => {
        counts.asked++;
        kinds[kind]++;
        counts[
          verdict === "supported"
            ? "supported"
            : readerOpposes(verdict)
              ? "unsupported"
              : "uncertain"
        ]++;
        // What the answer is worth depends on the kind: a "supported" is right on a true claim
        // and a false support on the other two.
        if (kind === "true") {
          if (verdict === "contradicted") counts.falseObjections++;
        } else if (verdict === "supported") counts.falseSupports++;
      },
    };
  });

  // Picks every reader failed on: nothing is stored for them, and the run says how many.
  let noAnswer = 0;
  let stop = "";
  // Real-error controls that were due and left for a later run, with the reason.
  let held = "";
  /** Asks and stores the controls in order, until `share` of the readers' output is used. */
  const askAll = async (list: readonly ControlPick[], share = 1) => {
    for (const [i, pick] of list.entries()) {
      const { claim, drone, spec, language } = pick.candidate;
      const { system, prompt, truncated } = entailmentPrompt(pick.text, [pick.question]);
      const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
      const spentUp = await outputStop("readers", { part: share, others: share === 1 });
      if (spentUp) {
        // The vote's controls were cut short, or the real-error ones have had their part.
        if (share === 1) stop = spentUp;
        else
          held = `${list.length - i} real-error control(s) left for later: they stop at ${share * 100} % of the readers' output; ${spentUp}`;
        return;
      }
      // A failed reader moves the control to the next independent one, never to a model that
      // extracted the claim - the same rule as the second reader.
      const extractors = new Set(extractorModels(claim));
      let remaining = options;
      let answered = false;
      for (;;) {
        const reader = independentReader(remaining, extractors);
        if (!reader) break;
        remaining = remaining.filter((o) => o !== reader);
        const res = await ask(reader, system, prompt, "controls");
        if (!res.ok) {
          // Not asked again in this run; the other readers go on.
          if (res.loopSpent) options = options.filter((o) => o.provider !== reader.provider);
          if (!res.outage) {
            await recordUsage("controls", { input: estimate, output: 0 });
            tokens.input += estimate;
          }
          continue;
        }
        const spent = res.usage ?? {
          input: estimate,
          output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
        };
        await recordUsage("controls", spent);
        tokens.input += spent.input;
        tokens.output += spent.output;
        const answer = readEntailmentReply(
          parseModelJson(res.content),
          ["1"],
          pick.text,
          truncated,
        ).get("1")!;
        await verification.recordControl({
          kind: pick.kind,
          claimId: claim.id,
          droneId: drone.id,
          specKey: spec.key,
          family: pick.family,
          language,
          sourceId: claim.sourceId,
          trueValue: cleanReading(spec, claim),
          alteredValue: pick.question.value,
          askedDroneId: pick.askedDroneId,
          askedAttribute: pick.askedAttribute,
          verdict: answer.verdict,
          span: answer.span ?? null,
          provider: reader.provider,
          model: reader.model,
          entailmentVersion: ENTAILMENT_VERSION,
        });
        pick.tally(answer.verdict);
        answered = true;
        break;
      }
      if (!answered) noAnswer++;
      if (!options.length) {
        stop = SHARE_SPENT;
        return;
      }
    }
  };
  let asking = picks.length;
  try {
    await askAll(picks);
    if (!stop && options.length) {
      const known = await askKnownAnswers(all, options);
      knownAnswers.asked = known.asked;
      knownAnswers.contradicted = known.contradicted;
      asking += known.asked;
      tokens.input += known.tokens.input;
      tokens.output += known.tokens.output;
    }
    if (!stop) {
      // Built only now: nothing about these can delay a control a vote waits for, or its order.
      const real = await realErrorPicks(all, options, picks, (verdict) => {
        realErrors.asked++;
        if (verdict === "supported") realErrors.supported++;
      });
      asking += real.length;
      await askAll(real, REAL_ERROR_CEILING_SHARE);
    }
  } finally {
    // Whatever stopped the loop, the controls already answered are on the record.
    if (counts.asked + realErrors.asked + knownAnswers.asked)
      await recordAutonomyEvent({
        action: "verifier_control_run",
        actor: "verifier-controls",
        actorKind: "verifier",
        targetCollection: "verifier_controls",
        targetId: "run",
        after: { ...counts, kinds, realErrors, knownAnswers },
        reversible: false,
      });
  }

  const done = held ? `asked every control for the votes; ${held}` : "asked every control due";
  const base = stop || (asking ? done : "no claim to control");
  return {
    ran: true,
    ...(asking ? {} : { nothingDue: true }),
    reason: asking
      ? `${base}; asked ${counts.asked + realErrors.asked + knownAnswers.asked}, ${noAnswer} had no reader answer`
      : base,
    ...counts,
    byKind: kinds,
    realErrors,
    knownAnswers,
    tokens,
  };
}

/** The controls' record for the current entailment version: overall and per stratum. */
export async function verifierControlsStatus(): Promise<VerifierControlsStatus> {
  // Without a database the repository has no controls to report.
  const { verification } = serverServices();
  const rows = await verification.controlVerdicts(ENTAILMENT_VERSION);
  return {
    summary: summarizeControls(rows),
    wrongSystem: summarizeWrongSystemControls(rows),
    trueControls: summarizeTrueControls(rows),
    realErrors: summarizeRealErrors(await verification.realErrorVerdicts(ENTAILMENT_VERSION)),
    strata: controlStrata(rows),
  };
}
