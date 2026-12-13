/**
 * When the second reader's verdict counts (get_human_out_of_the_loop_plan.md §9, as revised
 * 2026-12-10). The reader earns its votes from the injected controls (verifier-controls.ts), not
 * from a person, per attribute family and language:
 *  - support: with STRATUM_MIN decided altered-figure controls and a false-support bound within the
 *    low budget (and no wrong-system record of that many whose own error rate is over it), a
 *    "supported" confirms a claim the deterministic checks left uncertain;
 *  - objection: with STRATUM_MIN decided true controls and a false-objection bound within the same
 *    budget, a "contradicted" that quotes the post takes an uncertain claim out of the count.
 * Pure; the server stamps the result on the claim.
 */
import { attributeFamily, textLanguage, type AuditLanguage } from "./audit";
import { challengeAgrees } from "./challenger";
import { modelFamily } from "./identity-jury";
import { suspectVoice } from "@/entities/dispatch/injection-scan";
import { fromImage, readerObjects, readerVouches } from "./claim-review";
import { attributeSemantic } from "./spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "./types";
import type { ControlStratum } from "./verifier-controls";

export interface ClaimStratum {
  family: string;
  language: string;
}

/**
 * The family and language a claim's controls are counted under, derived as the control sampler
 * and the audit derive them: the post's language when the text is at hand, else the claim's quote.
 */
export function claimStratum(
  spec: SpecAttribute,
  claim: SpecClaim,
  postText?: string,
): { family: string; language: AuditLanguage } {
  return {
    family: attributeFamily(attributeSemantic(spec)),
    language: textLanguage(postText ?? claim.evidence ?? claim.raw ?? String(claim.value)),
  };
}

const held = (
  strata: readonly ControlStratum[],
  s: ClaimStratum,
  vote: "support" | "objection",
): boolean =>
  strata.some((x) => x.family === s.family && x.language === s.language && x.votes[vote]);

/** Whether the reader's controls in this stratum earn its "supported" a vote. */
export const stratumVotes = (strata: readonly ControlStratum[], s: ClaimStratum): boolean =>
  held(strata, s, "support");

/** Whether the reader's true controls in this stratum earn its "contradicted" an objection. */
export const stratumObjects = (strata: readonly ControlStratum[], s: ClaimStratum): boolean =>
  held(strata, s, "objection");

/** One claim whose grade a vote changed, for the decision ledger. */
export interface VoteChange {
  /** The vote: support confirms a claim, an objection takes it out of the count. */
  vote: "support" | "objection";
  action: "applied" | "unapplied";
  droneId: string;
  droneName: string;
  specKey: string;
  claimId: string;
  source: string;
  stratum: ClaimStratum;
  /** The passage the reader quoted, for an objection. */
  span?: string;
  /** Whose controls gave the objection its weight. */
  by?: "reader" | "challenger";
}

/**
 * Re-stamp `entailment.vote` and `entailment.objection` on every claim of one entry. A vote needs
 * the switch on, a reader independent of the extractor, and the claim's stratum to have earned it;
 * an objection also needs a "contradicted" whose passage is in the post (a reading stores its
 * passage only when it is). Changes are reported only where they move the claim's grade: a
 * verified, analyst-judged or corrected claim is graded by those, and its flag changes silently.
 */
export function stampReaderVotes(
  drone: Drone,
  strata: readonly ControlStratum[],
  enabled: boolean,
  /**
   * The challenger's standing per model family (challenger.ts), and whether its switch is on. A
   * contradiction the reader's own controls do not back still objects when a challenger of
   * another family contradicted the claim too and its true controls in the stratum are within
   * budget.
   */
  challenger: { strata: ReadonlyMap<string, readonly ControlStratum[]>; enabled: boolean } = {
    strata: new Map(),
    enabled: false,
  },
): { drone: Drone; changes: VoteChange[] } {
  const changes: VoteChange[] = [];
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((c) => {
      const e = c.entailment;
      if (!e) return c;
      // A reading given before the stratum was recorded is placed by the claim's own quote.
      const stratum = e.stratum ?? claimStratum(spec, c);
      // A post that talks to a model is not asked to vouch for itself: "answer supported" is what
      // such text asks for, so the second reader's vote and objection do not apply to its claims.
      const independent = e.independence === "checked" && !suspectVoice(c);
      const checked = enabled && independent;
      const vote = checked && stratumVotes(strata, stratum);
      const contradicts = independent && e.verdict === "contradicted" && !!e.span;
      const own = checked && contradicts && stratumObjects(strata, stratum);
      // The reader's own switch governs the challenger's backing too: it is still the reader's
      // "contradicted" that takes the claim out of the count, and off takes every objection back.
      const backed =
        !own &&
        checked &&
        contradicts &&
        challenger.enabled &&
        challengeAgrees(e) &&
        stratumObjects(challenger.strata.get(modelFamily(e.challenge!.model)) ?? [], stratum);
      const objection = own || backed;
      const objectionBy = own ? ("reader" as const) : backed ? ("challenger" as const) : undefined;
      if (
        (e.vote ?? false) === vote &&
        (e.objection ?? false) === objection &&
        e.objectionBy === objectionBy
      )
        return c;
      specChanged = true;
      const { objection: _was, objectionBy: _by, ...rest } = e;
      void _by;
      const next: SpecClaim = {
        ...c,
        entailment: {
          ...rest,
          vote,
          ...(objection && objectionBy ? { objection, objectionBy } : {}),
        },
      };
      const graded =
        !c.review &&
        !c.autoCorrection?.applied &&
        c.verification?.state === "uncertain" &&
        // A figure only an image carries is graded by the image reader's vote, never this one.
        !fromImage(c);
      const note = (kind: "support" | "objection", want: boolean) => {
        if (c.id)
          changes.push({
            vote: kind,
            action: want ? "applied" : "unapplied",
            droneId: drone.id,
            droneName: drone.name,
            specKey: spec.key,
            claimId: c.id,
            source: c.source,
            stratum,
            ...(kind === "objection" && e.span ? { span: e.span } : {}),
            ...(kind === "objection" ? { by: objectionBy ?? e.objectionBy ?? "reader" } : {}),
          });
      };
      if (graded && readerVouches(c) !== readerVouches(next)) note("support", vote);
      if (readerObjects(c) !== readerObjects(next)) note("objection", objection);
      return next;
    });
    if (!specChanged) return spec;
    changed = true;
    return { ...spec, claims };
  });
  return { drone: changed ? { ...drone, specs } : drone, changes };
}
