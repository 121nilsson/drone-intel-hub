import { canonicalJsonStringify } from "../drone/claim-fingerprint.ts";
import type { AssessmentState } from "../provenance/contract.ts";
import { compareCaptureRow } from "./capture-assessment.ts";
import type { AdmittedLineage } from "./lineage-admission.ts";
import type { LineageSnapshot, ObservedOccurrence } from "./lineage-observation.ts";

export type Predicate = { state: AssessmentState; reason: string };
export const predicate = (state: AssessmentState, reason: string): Predicate => ({ state, reason });
const unavailable = (reason: string) => predicate("unavailable", reason);
const conflicting = (reason: string) => predicate("conflicting", reason);
const invalid = (reason: string) => predicate("invalid", reason);
const corroborated = (reason: string) => predicate("corroborated", reason);
const same = (left: unknown, right: unknown) =>
  canonicalJsonStringify(left) === canonicalJsonStringify(right);

export function candidateRowObserved(snapshot: LineageSnapshot) {
  const { candidate } = snapshot;
  if (candidate.state === "absent") return unavailable("candidate_absent_in_snapshot");
  if (candidate.mirror === "conflicting") return conflicting("candidate_row_mirrors_disagree");
  if (!candidate.bytesDigest || candidate.mirror === "unavailable")
    return unavailable("candidate_bytes_unavailable");
  if (!candidate.projection) return invalid("candidate_projection_invalid");
  return corroborated("candidate_row_observed_at_revision");
}

export function candidateDispatchLink(entry: AdmittedLineage, snapshot: LineageSnapshot) {
  const { observation, receipt } = entry;
  const { dispatch, candidate } = snapshot;
  const capture = compareCaptureRow(receipt, { ...observation, row: dispatch.row });
  if (capture.projection.state !== "corroborated") return capture.projection;
  if (!dispatch.bytesDigest) return unavailable("current_dispatch_bytes_unavailable");
  if (dispatch.statusMirror === "conflicting")
    return conflicting("dispatch_status_mirror_disagrees");
  if (dispatch.statusMirror !== "consistent")
    return unavailable("dispatch_status_mirror_unavailable");
  if (dispatch.lineage.state === "invalid") return invalid("dispatch_processing_marker_invalid");
  if (!("value" in dispatch.lineage))
    return unavailable(
      dispatch.duplicateStub
        ? "captured_duplicate_stub"
        : dispatch.reanalysisPending
          ? "processing_or_reanalysis_pending"
          : "dispatch_processing_marker_missing",
    );
  const { attempt, result, selectedOutput } = dispatch.lineage.value;
  if (
    attempt.captureId !== observation.captureId ||
    attempt.epochId !== observation.epochId ||
    attempt.rowRef !== observation.rowRef ||
    attempt.attemptId === receipt.event.attemptId ||
    dispatch.duplicateStub
  )
    return conflicting("dispatch_processing_scope_mismatch");
  if (result === "failed") return unavailable("processing_attempt_failed");
  if (result === "irrelevant") return unavailable("processing_attempt_irrelevant");
  if (dispatch.reanalysisPending) return unavailable("processing_or_reanalysis_pending");
  if (!dispatch.isProcessed) return conflicting("processed_attempt_status_mismatch");
  if (dispatch.outputListMatches !== true || Boolean(selectedOutput) !== dispatch.outputIdListed)
    return conflicting("dispatch_output_list_disagrees");

  const row = candidateRowObserved(snapshot);
  if (row.state === "invalid" || row.state === "conflicting") return row;
  const projection = candidate.state === "found" ? candidate.projection : null;
  if (!projection || row.state !== "corroborated")
    return selectedOutput?.disposition.writeIntent === "none"
      ? unavailable("candidate_created_without_row_write")
      : row;
  if (projection.lineage.state === "invalid") return invalid("candidate_processing_marker_invalid");
  if (!("value" in projection.lineage))
    return projection.rowRef === observation.rowRef
      ? predicate("declared", "candidate_dispatch_join_key_only")
      : unavailable("candidate_lineage_missing");
  const candidateAttempt = projection.lineage.value.attempt;
  if (
    projection.rowRef !== observation.rowRef ||
    candidateAttempt.captureId !== observation.captureId ||
    candidateAttempt.epochId !== observation.epochId ||
    candidateAttempt.rowRef !== observation.rowRef
  )
    return conflicting("candidate_dispatch_scope_mismatch");
  if (!selectedOutput)
    return candidateAttempt.attemptId === attempt.attemptId
      ? conflicting("candidate_missing_from_its_attempt")
      : unavailable("candidate_from_separate_attempt_retained");
  if (
    selectedOutput.candidateId !== observation.candidateId ||
    !same(attempt, candidateAttempt) ||
    !same(selectedOutput.disposition, projection.lineage.value.disposition) ||
    selectedOutput.disposition.writeIntent !== "queued"
  )
    return conflicting("candidate_attempt_or_disposition_disagrees");
  if (capture.content.state !== "corroborated") return capture.content;
  if (!projection.rawTextDigest) return unavailable("candidate_input_bytes_unavailable");
  if (
    dispatch.row.state !== "found" ||
    dispatch.row.capture.state !== "present" ||
    dispatch.row.capture.observedTextDigest !== projection.rawTextDigest
  )
    return conflicting("candidate_input_differs_from_observed_dispatch");
  return corroborated("candidate_matches_persisted_processing_output");
}

export function occurrenceValue(occurrence: ObservedOccurrence | null) {
  if (occurrence?.row.state === "found" && "value" in occurrence.row.occurrence)
    return occurrence.row.occurrence.value;
  return undefined;
}

export function claimOccurrenceObserved(occurrence: ObservedOccurrence | null) {
  if (!occurrence) return unavailable("claim_occurrence_not_requested");
  if (occurrence.row.state === "absent") return unavailable("drone_absent_in_snapshot");
  if (!occurrence.row.bytesDigest) return unavailable("drone_bytes_unavailable");
  const { state } = occurrence.row.occurrence;
  if (state === "invalid") return invalid("claim_snapshot_invalid");
  if (state === "ambiguous") return conflicting("claim_occurrence_ambiguous");
  if (state !== "present") return unavailable(`claim_occurrence_${state}`);
  return corroborated("claim_occurrence_observed_at_revision");
}

export function claimCandidateLink(
  entry: AdmittedLineage,
  snapshot: LineageSnapshot,
  occurrence: ObservedOccurrence | null,
  candidateLink: Predicate,
) {
  const observed = claimOccurrenceObserved(occurrence);
  const claim = occurrenceValue(occurrence);
  if (!occurrence || !claim || observed.state !== "corroborated") return observed;
  if (claim.lineage.state === "invalid") return invalid("claim_processing_marker_invalid");
  if (claim.kind === "analyst_filed")
    return "value" in claim.lineage
      ? conflicting("analyst_filed_claim_carries_extraction_marker")
      : claim.rowRef === entry.observation.rowRef
        ? predicate("declared", "analyst_filed_inherited_source_context")
        : unavailable("analyst_filed_original_link_unavailable");
  if (claim.kind === "analyst_authored")
    return "value" in claim.lineage
      ? conflicting("analyst_authored_claim_carries_extraction_marker")
      : unavailable("analyst_authored_claim");
  if (!("value" in claim.lineage))
    return claim.rowRef === entry.observation.rowRef
      ? predicate("declared", "claim_source_join_key_only")
      : unavailable("claim_processing_marker_missing");
  if (occurrence.claimId === null) return unavailable("claim_uuid_unavailable");
  const { attempt, candidateId, droneRef, specRef, application, extractedKeyRef } =
    claim.lineage.value;
  const { observation } = entry;
  if (!claim.semanticRef) return unavailable("stored_spec_semantic_unavailable");
  if (
    claim.rowRef !== observation.rowRef ||
    attempt.rowRef !== observation.rowRef ||
    attempt.captureId !== observation.captureId ||
    attempt.epochId !== observation.epochId ||
    droneRef !== occurrence.droneRef ||
    specRef !== occurrence.specRef ||
    claim.lineage.value.claimId !== occurrence.claimId ||
    claim.lineage.value.semanticRef !== claim.semanticRef
  )
    return conflicting("claim_source_or_original_placement_changed");
  if (candidateId !== observation.candidateId)
    return conflicting("claim_occurrence_names_different_candidate");
  if (candidateLink.state !== "corroborated") return candidateLink;
  const candidate = snapshot.candidate.state === "found" ? snapshot.candidate.projection : null;
  if (!candidate || !("value" in candidate.lineage))
    return unavailable("candidate_marker_unavailable");
  const { disposition, attempt: candidateAttempt } = candidate.lineage.value;
  if (!same(attempt, candidateAttempt)) return conflicting("claim_processing_attempt_mismatch");
  if (
    disposition.outcome === "discarded" ||
    candidate.status === "discarded" ||
    (application === "processing" && disposition.outcome === "queued")
  )
    return conflicting("claim_incompatible_with_candidate_outcome");
  if (candidate.status === "pending") return unavailable("candidate_resolution_not_observed");
  if (candidate.targetDroneRef !== occurrence.droneRef)
    return conflicting("candidate_resolution_target_changed");
  if (
    application === "processing" &&
    (candidate.status !== disposition.outcome || candidate.resolvedBy !== "auto")
  )
    return unavailable("original_candidate_resolution_no_longer_observed");
  if (!candidate.specs) return unavailable("candidate_spec_payload_unavailable");
  if (
    !candidate.specs.some(
      (spec) => spec.keyRef === extractedKeyRef && spec.payload === claim.payload,
    )
  )
    return conflicting("claim_value_evidence_or_spec_differs_from_candidate");
  return corroborated(
    claim.kind === "original_misfiled"
      ? "original_extraction_occurrence_observed_after_move"
      : "post_derived_occurrence_matches_candidate",
  );
}

export function analystMoveLink(
  entry: AdmittedLineage,
  snapshot: LineageSnapshot,
  candidateLink: Predicate,
) {
  const { claim, movePeer } = snapshot;
  if (!claim || !movePeer) return unavailable("move_pair_not_requested");
  for (const occurrence of [claim, movePeer]) {
    const observed = claimOccurrenceObserved(occurrence);
    if (observed.state === "invalid" || observed.state === "conflicting") return observed;
    if (observed.state !== "corroborated") return unavailable("move_half_absent_or_undone");
  }
  const first = occurrenceValue(claim);
  const filedRef = first?.kind === "analyst_filed" ? claim : movePeer;
  const originalRef = filedRef === claim ? movePeer : claim;
  const original = occurrenceValue(originalRef);
  const filed = occurrenceValue(filedRef);
  if (!original || !filed) return unavailable("move_half_absent_or_undone");
  if (filed.kind !== "analyst_filed" || original.kind !== "original_misfiled")
    return unavailable("move_review_or_filing_no_longer_present");
  if (filed.lineage.state === "invalid") return invalid("filed_claim_processing_marker_invalid");
  if (filed.lineage.state === "present") return conflicting("filed_claim_has_extraction_lineage");
  if (original.movedReview.state === "invalid" || filed.filedFrom.state === "invalid")
    return invalid("analyst_move_marker_invalid");
  if (original.restoredMoveIdentity)
    return unavailable("move_review_refers_to_previous_occurrence");
  if (
    !("value" in original.movedReview) ||
    !("value" in filed.filedFrom) ||
    !originalRef.claimId ||
    !filedRef.claimId
  )
    return unavailable("typed_move_identity_unavailable");
  if (!original.claimIdUniqueOnDrone) return conflicting("move_source_uuid_ambiguous_on_drone");
  const out = original.movedReview.value;
  const into = filed.filedFrom.value;
  if (out.targetDroneRef !== filedRef.droneRef || out.targetSpecRef !== filedRef.specRef)
    return unavailable("original_move_review_points_to_different_occurrence");
  if (
    filedRef.claimId === originalRef.claimId ||
    out.moveRef !== into.moveRef ||
    into.sourceClaimId !== originalRef.claimId ||
    into.sourceDroneRef !== originalRef.droneRef ||
    out.system !== (originalRef.droneRef !== filedRef.droneRef) ||
    filed.rowRef !== original.rowRef
  )
    return conflicting("analyst_move_halves_disagree");
  if (out.at !== into.at) return unavailable("move_review_and_filing_times_differ");
  if (!into.uniqueAtTime) return conflicting("multiple_filed_occurrences_for_same_move");
  const originLink = claimCandidateLink(entry, snapshot, originalRef, candidateLink);
  if (originLink.state !== "corroborated") return originLink;
  return corroborated(out.system ? "cross_system_move_observed" : "same_system_move_observed");
}
