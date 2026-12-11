import { cleanReading } from "@/entities/drone/claim-reading";
import type { Drone } from "@/entities/drone/types";
import { readerOpposes } from "@/entities/drone/entailment-verdict";
import {
  ENTAILMENT_VERSION,
  entailmentPrompt,
  entailmentQuestion,
  extractorModels,
  independentReader,
  readEntailmentReply,
} from "@/entities/drone/entailment";
import {
  alteredControlValue,
  controlCandidates,
  controlStrata,
  summarizeControls,
  summarizeTrueControls,
  summarizeWrongSystemControls,
  wrongSystemFor,
  type ControlCandidate,
  type ControlKind,
} from "@/entities/drone/verifier-controls";
import type { VerifierControlRun, VerifierControlsStatus } from "@/shared/contracts/verification";
import { parseModelJson } from "@/shared/infra/model-json";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import {
  CEILING,
  CHARS_PER_TOKEN,
  OUTPUT_RESERVE,
  ask,
  readerOptions,
  recordUsage,
  usedToday,
} from "@/shared/infra/verification/entailment.server";

/**
 * The verifier controls (migrations/025, 032): the second reader is shown claims whose answer is
 * known by construction and the answers are stored, so its error rates are measured without a
 * person. Three kinds, each through the real question builder:
 *  - altered: a verified claim with a figure its post does not contain; "supported" is a false
 *    support;
 *  - true: a verified claim as it is; "contradicted" is a false objection;
 *  - wrong system: a verified claim asked about another system the post does not name;
 *    "supported" is a false support of the identity kind.
 * Each pick takes the kind with the fewest answers in its own family and language, so the strata
 * fill evenly. A claim has at most one control per entailment version.
 *
 * Measured only. Nothing here writes to the catalogue, and nothing here reads the audit seed set
 * (verification_audit). The reader, its prompt, its provider order and its daily ceiling are the
 * second reader's own (entailment.server.ts), so a control costs what a real question costs.
 */

/** Controls asked per hourly run: few enough that the ceiling is shared with the reader. */
const CONTROLS_PER_RUN = 10;

/** A candidate with its post, its kind and what the reader will be asked about. */
interface ControlPick extends ControlCandidate {
  kind: ControlKind;
  post: { id: string; text: string };
  /** The value the question carries: the altered reading, or undefined for the claim's own. */
  altered?: string | undefined;
  /** The system the question names: the claim's own, or another one for a wrong-system control. */
  asked: Drone;
}

/** The tie order when two kinds have been asked equally often in a stratum. */
const KIND_ORDER: readonly ControlKind[] = ["altered", "wrong_system", "true"];

/**
 * One hourly run: up to CONTROLS_PER_RUN controls, one per post, newest posts first. Returns at
 * once, with the reason, when the switch is off or there is no database.
 */
export async function runVerifierControls(): Promise<VerifierControlRun> {
  const empty = { asked: 0, supported: 0, unsupported: 0, uncertain: 0 };
  const byKind = (): Record<ControlKind, number> => ({ altered: 0, true: 0, wrong_system: 0 });
  const tokens = { input: 0, output: 0 };
  const { backend, verification } = serverServices();
  if (!backend.capabilities.sql)
    return { ran: false, reason: "no database configured", ...empty, byKind: byKind(), tokens };
  if (!autonomySwitchEnabled("ai_verifier"))
    return { ran: false, reason: "AI_VERIFIER=off", ...empty, byKind: byKind(), tokens };
  const options = readerOptions();
  if (!options.length)
    return { ran: false, reason: "no AI provider configured", ...empty, byKind: byKind(), tokens };

  const drones = new LocalDroneRepository();
  await drones.attach(await backend.documents());
  const asked = new Set(await verification.askedClaimIds(ENTAILMENT_VERSION));

  // The language of a candidate reads its post, so the posts are loaded first: once to find the
  // posts the candidates come from, then the candidates again with those texts in hand.
  const all = drones.list();
  const sourceIds = [...new Set(controlCandidates(all, asked).map((c) => c.claim.sourceId))];
  const posts = new Map(
    sourceIds.length
      ? (await verification.postTexts(sourceIds)).flatMap((r) =>
          r.text ? [[r.id, { text: r.text, at: +r.created_at }] as const] : [],
        )
      : [],
  );
  const candidates = controlCandidates(
    all,
    asked,
    new Map([...posts].map(([id, p]) => [id, p.text])),
  ).filter((c) => posts.has(c.claim.sourceId));

  // At most one control per post, newest post first, of the kind its stratum has the fewest
  // answers for. The first claim of a post that can be asked at all is the one asked.
  const answered = new Map<string, number>();
  for (const r of await verification.controlVerdicts(ENTAILMENT_VERSION)) {
    const k = `${r.family ?? ""}|${r.language ?? ""}|${r.kind ?? "altered"}`;
    answered.set(k, (answered.get(k) ?? 0) + 1);
  }
  const byPost = new Map<string, ControlCandidate[]>();
  for (const c of candidates)
    byPost.set(c.claim.sourceId, [...(byPost.get(c.claim.sourceId) ?? []), c]);
  const picks: ControlPick[] = [];
  for (const postId of [...byPost.keys()].sort((a, b) => posts.get(b)!.at - posts.get(a)!.at)) {
    if (picks.length >= CONTROLS_PER_RUN) break;
    const post = posts.get(postId)!;
    const c = byPost.get(postId)![0]!;
    const count = (kind: ControlKind) => answered.get(`${c.family}|${c.language}|${kind}`) ?? 0;
    const altered = alteredControlValue(c.spec, c.claim, post.text);
    const other = wrongSystemFor(c, all, post.text);
    const feasible = KIND_ORDER.filter(
      (k) => k === "true" || (k === "altered" ? !!altered : !!other),
    ).sort((a, b) => count(a) - count(b));
    const kind = feasible[0]!;
    answered.set(`${c.family}|${c.language}|${kind}`, count(kind) + 1);
    picks.push({
      ...c,
      kind,
      post: { id: postId, text: post.text },
      ...(kind === "altered" ? { altered } : {}),
      asked: kind === "wrong_system" ? other! : c.drone,
    });
  }

  const counts = { asked: 0, supported: 0, unsupported: 0, uncertain: 0 };
  const kinds = byKind();
  // Picks every reader failed on: nothing is stored for them, and the run says how many.
  let noAnswer = 0;
  let stop = "";
  try {
    for (const pick of picks) {
      // The same question a real one is: an altered control changes the value, a wrong-system
      // control the system, and a true control nothing.
      const question = entailmentQuestion("1", pick.asked, pick.spec, pick.claim, pick.altered);
      const { system, prompt, truncated } = entailmentPrompt(pick.post.text, [question]);
      const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
      const used = await usedToday();
      if (used.input + estimate > CEILING.input || used.output + OUTPUT_RESERVE > CEILING.output) {
        stop = `daily token ceiling reached (${used.input} input, ${used.output} output today)`;
        break;
      }
      // A failed reader moves the control to the next independent one, never to a model that
      // extracted the claim - the same rule as the second reader.
      const extractors = new Set(extractorModels(pick.claim));
      let remaining = options;
      let answered = false;
      for (;;) {
        const reader = independentReader(remaining, extractors);
        if (!reader) break;
        remaining = remaining.filter((o) => o !== reader);
        const res = await ask(reader, system, prompt, "controls");
        if (!res.ok) {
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
          pick.post.text,
          truncated,
        ).get("1")!;
        await verification.recordControl({
          kind: pick.kind,
          claimId: pick.claim.id,
          droneId: pick.drone.id,
          specKey: pick.spec.key,
          family: pick.family,
          language: pick.language,
          sourceId: pick.post.id,
          trueValue: cleanReading(pick.spec, pick.claim),
          alteredValue: pick.altered ?? cleanReading(pick.spec, pick.claim),
          askedDroneId: pick.kind === "wrong_system" ? pick.asked.id : null,
          verdict: answer.verdict,
          span: answer.span ?? null,
          provider: reader.provider,
          model: reader.model,
          entailmentVersion: ENTAILMENT_VERSION,
        });
        counts.asked++;
        kinds[pick.kind]++;
        counts[
          answer.verdict === "supported"
            ? "supported"
            : readerOpposes(answer.verdict)
              ? "unsupported"
              : "uncertain"
        ]++;
        answered = true;
        break;
      }
      if (!answered) noAnswer++;
    }
  } finally {
    // Whatever stopped the loop, the controls already answered are on the record.
    if (counts.asked)
      await recordAutonomyEvent({
        action: "verifier_control_run",
        actor: "verifier-controls",
        actorKind: "verifier",
        targetCollection: "verifier_controls",
        targetId: "run",
        after: { ...counts, kinds },
        reversible: false,
      });
  }

  const base = stop || (picks.length ? "asked every control due" : "no claim to control");
  return {
    ran: true,
    reason: picks.length
      ? `${base}; asked ${counts.asked}, ${noAnswer} had no reader answer`
      : base,
    ...counts,
    byKind: kinds,
    tokens,
  };
}

/** The controls' record for the current entailment version: overall and per stratum. */
export async function verifierControlsStatus(): Promise<VerifierControlsStatus> {
  // Without a database the repository has no controls to report.
  const rows = await serverServices().verification.controlVerdicts(ENTAILMENT_VERSION);
  return {
    summary: summarizeControls(rows),
    wrongSystem: summarizeWrongSystemControls(rows),
    trueControls: summarizeTrueControls(rows),
    strata: controlStrata(rows),
  };
}
