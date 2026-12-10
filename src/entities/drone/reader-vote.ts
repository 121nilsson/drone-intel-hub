/**
 * When the second reader's verdict counts (get_human_out_of_the_loop_plan.md §9, as revised
 * 2026-12-10). The reader earns its vote from the injected controls (verifier-controls.ts), not
 * from a person: in an attribute family and language where it has answered at least STRATUM_MIN
 * controls and its false-support bound is within the low budget, a "supported" from it confirms a
 * claim the deterministic checks left uncertain. Pure; the server stamps the result on the claim.
 */
import { attributeFamily, textLanguage, type AuditLanguage } from "./audit";
import { readerVouches } from "./claim-review";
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

/** Whether the reader's controls in this stratum are within the budget. */
export function stratumVotes(strata: readonly ControlStratum[], s: ClaimStratum): boolean {
  return strata.some(
    (x) => x.family === s.family && x.language === s.language && x.status === "within",
  );
}

/** One claim whose grade the vote changed, for the decision ledger. */
export interface VoteChange {
  action: "applied" | "unapplied";
  droneId: string;
  droneName: string;
  specKey: string;
  claimId: string;
  source: string;
  stratum: ClaimStratum;
}

/**
 * Re-stamp `entailment.vote` on every claim of one entry. A vote needs the switch on, a reader
 * independent of the extractor, and the claim's stratum within budget. Changes are
 * reported only where they move the claim's grade: a verified, analyst-judged or corrected claim
 * is graded by those, and its flag changes silently.
 */
export function stampReaderVotes(
  drone: Drone,
  strata: readonly ControlStratum[],
  enabled: boolean,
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
      const want = enabled && e.independence === "checked" && stratumVotes(strata, stratum);
      if ((e.vote ?? false) === want) return c;
      specChanged = true;
      const next: SpecClaim = { ...c, entailment: { ...e, vote: want } };
      const graded =
        !c.review && !c.autoCorrection?.applied && c.verification?.state === "uncertain";
      if (graded && readerVouches(c) !== readerVouches(next) && c.id)
        changes.push({
          action: want ? "applied" : "unapplied",
          droneId: drone.id,
          droneName: drone.name,
          specKey: spec.key,
          claimId: c.id,
          source: c.source,
          stratum,
        });
      return next;
    });
    if (!specChanged) return spec;
    changed = true;
    return { ...spec, claims };
  });
  return { drone: changed ? { ...drone, specs } : drone, changes };
}
