import { extractorModels, type ReaderOption } from "./entailment";
import { modelFamily } from "./identity-jury";
import { ANALYST_SOURCE } from "./claim-review";
import type { ClaimEntailment, SpecClaim } from "./types";
import { controlStrata, type ControlAnswer, type ControlStratum } from "./verifier-controls";

/**
 * The challenger (plan §4.3 step 8, "a second judge on disagreement"): when the second reader
 * contradicts a claim the deterministic checks left uncertain, but its own true controls have not
 * earned that "contradicted" an objection in the claim's stratum, a model of another family reads
 * the same question blind. Only when both contradict the claim, each with a passage the post
 * contains, and the challenger's own true controls in that stratum keep false objections within
 * budget, does the objection count (the claim is shown, not counted). Anything else changes
 * nothing: "still uncertain is uncertain, not a ticket".
 *
 * It only ever adds weight to an objection, never a "supported": a figure two models cannot find
 * is not thereby confirmed, and the reader's support vote has its own controls. Pure.
 */

export const CHALLENGER_ACTOR = "verification:challenger";

/** The kind a challenger's true control is stored as (migration 040), apart from the reader's. */
export const CHALLENGER_CONTROL_KIND = "challenger_true";

/**
 * A claim waiting for a challenge: uncertain, machine-made, contradicted by an independent reader
 * with a passage, holding no objection of the reader's own, and not yet challenged on this reading.
 */
export function needsChallenge(c: SpecClaim): boolean {
  const e = c.entailment;
  if (!e || !c.id) return false;
  if (c.verification?.state !== "uncertain") return false;
  if (c.review || c.autoCorrection?.applied) return false;
  if (c.source === ANALYST_SOURCE || c.extractionEngine === "analyst") return false;
  if (c.extractionEngine === "reference") return false;
  if (e.verdict !== "contradicted" || !e.span || e.independence !== "checked") return false;
  if (e.objection && e.objectionBy !== "challenger") return false;
  if (!e.claimFingerprint) return false;
  return !e.challenge || e.challenge.claimFingerprint !== e.claimFingerprint;
}

/** The families a challenger must not share: the reader's and every extractor's. */
export function excludedFamilies(c: SpecClaim): Set<string> {
  return new Set(
    [c.entailment?.model, ...extractorModels(c)].filter((m): m is string => !!m).map(modelFamily),
  );
}

/** The first option of a family none of `excluded` has. A model that shares one is no challenger. */
export function challengerFor(
  options: readonly ReaderOption[],
  excluded: ReadonlySet<string>,
): ReaderOption | undefined {
  return options.find((o) => !excluded.has(modelFamily(o.model)));
}

/** The challenge stands for the reading as it is now, and contradicts it with a passage. */
export function challengeAgrees(e: ClaimEntailment): boolean {
  const ch = e.challenge;
  return (
    !!ch &&
    ch.verdict === "contradicted" &&
    !!ch.span &&
    !!e.claimFingerprint &&
    ch.claimFingerprint === e.claimFingerprint
  );
}

/** One stored challenger control: a verified claim as it is, and what the challenger said. */
export interface ChallengerControlRow extends Omit<ControlAnswer, "kind"> {
  model: string | null;
}

/**
 * The challenger's standing per model family and stratum, from its true controls: a
 * "contradicted" on a verified claim as it is, is a false objection. The same bound and minimum
 * as the reader's objection (verifier-controls.ts), read through the same function.
 */
export function challengerStrata(
  rows: readonly ChallengerControlRow[],
): Map<string, ControlStratum[]> {
  const byFamily = new Map<string, ControlAnswer[]>();
  for (const r of rows) {
    if (!r.model) continue;
    const f = modelFamily(r.model);
    byFamily.set(f, [
      ...(byFamily.get(f) ?? []),
      { verdict: r.verdict, family: r.family ?? null, language: r.language ?? null, kind: "true" },
    ]);
  }
  return new Map([...byFamily].map(([f, answers]) => [f, controlStrata(answers)]));
}
