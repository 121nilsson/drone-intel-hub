import { convert } from "@/entities/normalization/units";
import { canonicalJsonStringify } from "./claim-fingerprint";
import { originalMoveReview, specIdentity } from "./claim-review";
import type { AutoCorrection, CorrectionReplacement, Drone, SpecClaim } from "./types";

export function hasCorrectionProposal(
  fix: AutoCorrection,
): fix is AutoCorrection & { value: number } {
  return fix.kind === "unit" && typeof fix.value === "number" && Number.isFinite(fix.value);
}

export function replacementReading(claim: SpecClaim): Omit<CorrectionReplacement, "id"> {
  const { canonicalValue, canonicalUnit, range } = claim.normalized ?? {};
  const value =
    canonicalValue ?? (!range && typeof claim.value === "number" ? claim.value : undefined);
  // Exact points are fully described by the canonical value and unit.
  const span =
    range && (range.qualifier !== "exact" || canonicalValue === undefined) ? range : undefined;
  return {
    ...(value !== undefined ? { value } : {}),
    ...(canonicalUnit !== undefined ? { unit: canonicalUnit } : {}),
    ...(span ? { range: { ...span } } : {}),
  };
}

/** Comparable point values agree only at the same normalized value and unit. */
export function replacementAgreement(
  proposal: AutoCorrection,
  replacement: ReturnType<typeof replacementReading>,
): boolean | undefined {
  if (
    !hasCorrectionProposal(proposal) ||
    !proposal.unit ||
    !replacement.unit ||
    replacement.value === undefined
  )
    return undefined;
  const proposed = convert(proposal.value, proposal.unit, replacement.unit);
  return proposed === undefined ? undefined : proposed === replacement.value;
}

/**
 * Only current decisions count. Edits replace the review; re-extraction carries over just the
 * verdict. A merge can preserve the original bytes at a different placement, so check the stored
 * identities and the replacement again here. Previous decisions do not form a history.
 */
export function summarizeCorrectionDecisions(drones: readonly Drone[]) {
  const summary = {
    decisions: 0,
    flagAgreed: 0,
    proposalsJudged: 0,
    accepted: 0,
    rejectedWithoutReplacement: 0,
    alternatives: 0,
    comparable: 0,
    exactMatches: 0,
    unknownComparison: 0,
    sourceChecked: 0,
    legacy: 0,
    stale: 0,
    missing: 0,
    ambiguous: 0,
  };
  const occurrences = new Map<string, number>();
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const { id } of spec.claims) if (id) occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
  for (const drone of drones) {
    const placements = drone.specs.map(specIdentity);
    for (const [index, spec] of drone.specs.entries()) {
      const placement = placements[index]!;
      for (const claim of spec.claims) {
        const review = claim.review;
        if (!review) continue;
        const decision = review.correctionDecision;
        if (!decision) {
          if (claim.autoCorrection) summary.legacy++;
          continue;
        }
        if (decision.version !== 1 || !decision.original?.claimId || !decision.proposal) {
          summary.stale++;
          continue;
        }
        const { original, proposal, replacement, outcome } = decision;
        if (
          (occurrences.get(original.claimId) ?? 0) > 1 ||
          placements.indexOf(placement) !== placements.lastIndexOf(placement) ||
          (replacement && (occurrences.get(replacement.id) ?? 0) > 1)
        ) {
          summary.ambiguous++;
          continue;
        }
        const confirming = outcome === "confirm_original";
        const replaced = outcome === "accept_proposal" || outcome === "enter_replacement";
        if (
          original.droneId !== drone.id ||
          original.claimId !== claim.id ||
          original.placement !== placement ||
          canonicalJsonStringify(proposal) !== canonicalJsonStringify(claim.autoCorrection) ||
          review.verdict !== (confirming ? "confirmed" : "rejected") ||
          review.movedTo ||
          review.movedToDroneId ||
          review.moveId ||
          claim.movedFrom ||
          (outcome === "accept_proposal" && !hasCorrectionProposal(proposal)) ||
          ![confirming, replaced, outcome === "reject_without_replacement"].some(Boolean)
        ) {
          summary.stale++;
          continue;
        }
        if (replaced && (!replacement || !occurrences.has(replacement.id))) {
          summary.missing++;
          continue;
        }
        if (replacement) {
          const { id, ...recordedReading } = replacement;
          const filed = spec.claims.find((c) => c.id === id);
          if (
            !replaced ||
            !filed ||
            filed === claim ||
            filed.extractionEngine !== "analyst" ||
            filed.movedFrom ||
            filed.date !== review.at ||
            !originalMoveReview(filed, review.at) ||
            canonicalJsonStringify(replacementReading(filed)) !==
              canonicalJsonStringify(recordedReading)
          ) {
            summary.stale++;
            continue;
          }
          if (decision.sourceChecked) summary.sourceChecked++;
          if (hasCorrectionProposal(proposal)) {
            const agreement = replacementAgreement(proposal, replacement);
            if (agreement === undefined) summary.unknownComparison++;
            else {
              summary.comparable++;
              if (agreement) summary.exactMatches++;
            }
          }
        }
        summary.decisions++;
        if (!confirming) summary.flagAgreed++;
        if (hasCorrectionProposal(proposal)) summary.proposalsJudged++;
        if (outcome === "accept_proposal") summary.accepted++;
        if (outcome === "reject_without_replacement") summary.rejectedWithoutReplacement++;
        if (outcome === "enter_replacement") summary.alternatives++;
      }
    }
  }
  return summary;
}
