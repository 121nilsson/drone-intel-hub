import type { RawDispatch } from "@/entities/dispatch/types";
import type {
  CandidateOutcome,
  CandidateOutputV1,
  ClaimProcessingV1,
  DispatchProcessingV1,
  ProcessingAttemptV1,
} from "@/entities/dispatch/processing-lineage";
import type { Candidate } from "@/entities/drone/types";

export function beginProcessingLineage(
  dispatch: RawDispatch,
  enabled: boolean | undefined,
): ProcessingAttemptV1 | undefined {
  const capture = dispatch.capture;
  if (
    !enabled ||
    capture?.schemaVersion !== "dispatch-capture-1.0.0" ||
    dispatch.status === "duplicate" ||
    dispatch.duplicateOf
  )
    return undefined;
  return {
    schemaVersion: "dispatch-processing-attempt-1.0.0",
    captureId: capture.captureId,
    epochId: capture.epochId,
    dispatchId: dispatch.id,
    attemptId: crypto.randomUUID(),
    mode: dispatch.reanalyze ? "reanalysis" : "initial",
    execution: "unavailable",
  };
}

export function describeCandidateOutput(
  candidate: Candidate,
  attempt: ProcessingAttemptV1 | undefined,
  outcome: CandidateOutcome,
  writeIntent: CandidateOutputV1["writeIntent"] = "queued",
) {
  if (attempt) candidate.processingLineage = { ...attempt, outcome, writeIntent };
}

export function finishProcessingLineage(
  dispatch: RawDispatch,
  attempt: ProcessingAttemptV1 | undefined,
  result: DispatchProcessingV1["result"],
  candidates: readonly Candidate[] = [],
): Pick<RawDispatch, "processingLineage"> {
  // The latest attempted processing can happen outside the enrollment path.
  if (!attempt) return dispatch.processingLineage ? { processingLineage: undefined } : {};
  const outputs = candidates.flatMap(({ id, processingLineage }) =>
    processingLineage?.attemptId === attempt.attemptId
      ? [
          {
            candidateId: id,
            outcome: processingLineage.outcome,
            writeIntent: processingLineage.writeIntent,
          },
        ]
      : [],
  );
  return { processingLineage: { ...attempt, result, outputs } };
}

export function claimProcessingRef(
  candidate: Candidate,
  application: ClaimProcessingV1["application"],
) {
  if (!candidate.processingLineage) return {};
  const { outcome, writeIntent, ...attempt } = candidate.processingLineage;
  if (outcome === "discarded" || writeIntent !== "queued") return {};
  const processingLineage = {
    schemaVersion: "claim-processing-occurrence-1.0.0",
    attempt,
    candidateId: candidate.id,
    application,
  } as const;
  return { processingLineage };
}
