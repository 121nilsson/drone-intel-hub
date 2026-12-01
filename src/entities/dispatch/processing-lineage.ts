/** Application declarations. Only an independently observed snapshot can establish persistence. */
export interface ProcessingAttemptV1 {
  schemaVersion: "dispatch-processing-attempt-1.0.0";
  captureId: string;
  epochId: string;
  dispatchId: string;
  attemptId: string;
  mode: "initial" | "reanalysis";
  execution: "unavailable";
}

export type CandidateOutcome = "queued" | "discarded" | "merged" | "promoted";

export interface CandidateOutputV1 {
  outcome: CandidateOutcome;
  writeIntent: "queued" | "none";
}

export interface DispatchProcessingV1 extends ProcessingAttemptV1 {
  result: "processed" | "irrelevant" | "failed";
  outputs: Array<CandidateOutputV1 & { candidateId: string }>;
}

export interface CandidateProcessingV1 extends ProcessingAttemptV1, CandidateOutputV1 {}

export interface ClaimProcessingV1 {
  schemaVersion: "claim-processing-occurrence-1.0.0";
  attempt: ProcessingAttemptV1;
  candidateId: string;
  claimId: string;
  application: "processing" | "later_resolution";
  droneId: string;
  specKey: string;
  extractedKey: string;
  semantic: string;
}
