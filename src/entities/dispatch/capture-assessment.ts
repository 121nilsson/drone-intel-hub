import type { AssessmentState } from "../provenance/contract.ts";
import { maxEvidenceBytes } from "../provenance/contract.ts";
import { parseJsonBytes } from "../provenance/admission.ts";
import { captureUuid } from "./capture-contract.ts";
import {
  dispatchCapturePolicy,
  dispatchDatasetDigest,
  receiptDataset,
  receiptRecord,
  rowObservationRecord,
  type CaptureEvidenceKind,
  type DispatchCapturePolicyV1,
  type DispatchReceiptV1,
  type DispatchRowObservationV1,
} from "./capture-evidence.ts";
import { dispatchSha256 } from "./capture-projection.ts";
import { assessCaptureExecution, type DispatchExecutionEvidence } from "./capture-execution.ts";

export type CaptureEvidenceInput = {
  kind: CaptureEvidenceKind;
  expectedDigest?: string;
} & ({ bytes: Uint8Array } | { readError: "missing" | "unreadable" | "invalid_file" });
type Result = { state: AssessmentState; reason: string };
const result = (state: AssessmentState, reason: string): Result => ({ state, reason });

export function admitCaptureEvidence(
  input: CaptureEvidenceInput,
  policy?: DispatchCapturePolicyV1,
) {
  const kind = input.kind;
  const base = { kind, digest: null };
  if ("readError" in input)
    return {
      ...base,
      ...result(input.readError === "invalid_file" ? "invalid" : "unavailable", input.readError),
    };
  if (input.bytes.length > maxEvidenceBytes)
    return { ...base, ...result("invalid", "evidence_too_large") };
  const bytes = new Uint8Array(input.bytes);
  const digest = dispatchSha256(bytes);
  const finish = (state: AssessmentState, reason: string) => ({
    kind,
    digest,
    ...result(state, reason),
  });
  if (input.expectedDigest !== undefined && input.expectedDigest !== digest)
    return finish("invalid", "expected_digest_mismatch");
  let json: unknown;
  try {
    json = parseJsonBytes(bytes);
  } catch {
    return finish("invalid", "malformed_evidence_json");
  }
  const receipt = kind === "receipt" ? receiptRecord.safeParse(json) : null;
  const row = kind === "row" ? rowObservationRecord.safeParse(json) : null;
  if (!receipt?.success && !row?.success) return finish("invalid", "invalid_evidence_schema");
  if (!policy) return finish("declared", "operator_policy_unavailable");
  if (policy.revokedDigests?.includes(digest)) return finish("unavailable", "evidence_revoked");
  if (!policy.pins.some((pin) => pin.kind === kind && pin.digest === digest))
    return finish("declared", "operator_pin_missing");
  if (receipt?.success) {
    if (!receiptDataset(policy, receipt.data))
      return finish("unavailable", "stream_or_epoch_not_enrolled");
    return { ...finish("corroborated", "receipt_policy_pin_matched"), receipt: receipt.data };
  }
  if (row?.success) {
    const dataset = policy.datasets.find(({ id }) => id === row.data.datasetId);
    if (!dataset || dispatchDatasetDigest(dataset) !== row.data.datasetBinding)
      return finish("unavailable", "dataset_policy_binding_mismatch");
    return { ...finish("corroborated", "row_observation_policy_pin_matched"), row: row.data };
  }
  return finish("invalid", "invalid_evidence_schema");
}

export function compareCaptureRow(
  receipt: DispatchReceiptV1,
  observed: Pick<DispatchRowObservationV1, "captureId" | "epochId" | "rowRef" | "row">,
) {
  const { event } = receipt;
  const { row } = observed;
  const both = (value: Result) => ({ storage: value, projection: value, content: value });
  if (
    observed.epochId !== event.epochId ||
    observed.rowRef !== event.rowRef ||
    observed.captureId !== event.captureId
  )
    return both(result("conflicting", "row_observation_subject_mismatch"));
  if (row.state !== "found") return both(result("unavailable", row.state));
  if (row.mirror === "conflicting") return both(result("conflicting", "row_mirrors_disagree"));
  const { capture } = row;
  if (capture.state === "invalid") return both(result("invalid", "persisted_capture_invalid"));
  if (capture.state !== "present")
    return both(result("unavailable", `persisted_capture_${capture.state}`));
  if (capture.captureId !== event.captureId)
    return both(result("conflicting", "persisted_capture_id_mismatch"));
  if (capture.epochId !== event.epochId)
    return both(result("conflicting", "persisted_epoch_mismatch"));
  if (capture.attemptId !== event.attemptId || capture.capturedAt !== event.capturedAt)
    return both(result("conflicting", "persisted_capture_context_mismatch"));
  if (capture.projectionDigest !== event.projectionDigest)
    return both(result("conflicting", "persisted_projection_digest_mismatch"));
  if (
    capture.reconstructedDigest !== null &&
    capture.reconstructedDigest !== event.projectionDigest
  )
    return both(result("conflicting", "reconstructed_projection_mismatch"));
  const storage = result("corroborated", "capture_marker_observed_in_bound_row");
  if (capture.reconstructedDigest === null) {
    const unavailable = result("unavailable", "projection_inputs_unavailable");
    return { storage, projection: unavailable, content: unavailable };
  }
  return {
    storage,
    projection: result("corroborated", "persisted_projection_reconstructed"),
    content:
      capture.observedTextDigest === null
        ? result("unavailable", "original_text_not_replayable")
        : capture.observedTextDigest === capture.declaredTextDigest
          ? result("corroborated", "observed_utf8_text_matches_capture_digest")
          : result("conflicting", "observed_utf8_text_differs"),
  };
}

export function observedProjectionComparison(
  projection: Result,
): DispatchRowObservationV1["projectionComparison"] {
  if (projection.state === "corroborated") return "match";
  if (projection.state === "conflicting") return "mismatch";
  return "unavailable";
}

const stateOrder: AssessmentState[] = [
  "conflicting",
  "invalid",
  "corroborated",
  "declared",
  "unavailable",
];
function summarize(results: Result[], fallback: string) {
  const state =
    stateOrder.find((state) => results.some((item) => item.state === state)) ?? "unavailable";
  return {
    state,
    reasons: [...new Set(results.length ? results.map(({ reason }) => reason) : [fallback])].sort(),
  };
}

export function assessDispatchCapture(
  captureIdInput: string,
  inputs: CaptureEvidenceInput[],
  policyInput?: unknown,
  release?: DispatchExecutionEvidence,
) {
  const captureId = captureUuid.parse(captureIdInput);
  const policy = dispatchCapturePolicy.safeParse(policyInput).data;
  const entries = inputs.map((input) => admitCaptureEvidence(input, policy));
  const audits = entries.map(({ kind, digest, state, reason }) =>
    JSON.stringify({ kind, digest, state, reason }),
  );
  const evidence = [...new Set(audits)]
    .sort()
    .map(
      (entry) => JSON.parse(entry) as { kind: CaptureEvidenceKind; digest: string | null } & Result,
    );
  const receipts = entries.flatMap((entry) =>
    "receipt" in entry && entry.receipt?.event.captureId === captureId
      ? [{ receipt: entry.receipt, digest: entry.digest }]
      : [],
  );
  const eventKeys = new Set(
    receipts.map(({ receipt }) => JSON.stringify([receipt.stream, receipt.event])),
  );
  const event =
    eventKeys.size > 1
      ? result("conflicting", "incompatible_events_for_capture_id")
      : eventKeys.size === 1
        ? result("corroborated", "event_retained_in_enrolled_stream")
        : result("unavailable", "no_admitted_receipt");
  const comparisons =
    event.state === "corroborated" && policy
      ? entries.flatMap((entry) => {
          if (!("row" in entry) || !entry.row || entry.row.captureId !== captureId) return [];
          const associated = receipts.find(({ digest }) => digest === entry.row?.receiptDigest);
          if (!associated || receiptDataset(policy, associated.receipt)?.id !== entry.row.datasetId)
            return [];
          const compared = compareCaptureRow(associated.receipt, entry.row);
          if (
            observedProjectionComparison(compared.projection) !== entry.row.projectionComparison
          ) {
            const invalid = result("invalid", "row_projection_summary_inconsistent");
            return [{ storage: invalid, projection: invalid, content: invalid }];
          }
          return [compared];
        })
      : [];
  const fallback =
    event.state === "corroborated" ? "no_admitted_row_for_receipt_and_dataset" : event.reason;
  const clockEnrolled = receipts.some(({ receipt }) =>
    policy?.enrollments.some(
      ({ epochId, streams }) =>
        epochId === receipt.event.epochId &&
        streams.some(
          (stream) =>
            stream.clock === "continuous_docker_host_utc" &&
            stream.engineId === receipt.stream.engineId &&
            stream.containerId === receipt.stream.containerId,
        ),
    ),
  );
  return {
    schemaVersion: "dispatch-capture-assessment-1.0.0",
    captureId,
    policyState: policy ? "configured" : policyInput === undefined ? "missing" : "invalid",
    evidence,
    predicates: {
      capture_event_observed: summarize([event], fallback),
      capture_row_observed: summarize(
        comparisons.map(({ storage }) => storage),
        fallback,
      ),
      capture_projection_match: summarize(
        comparisons.map(({ projection }) => projection),
        fallback,
      ),
      capture_original_text_match: summarize(
        comparisons.map(({ content }) => content),
        fallback,
      ),
      capture_execution_binding: assessCaptureExecution(
        event.state === "corroborated" ? receipts.map(({ receipt }) => receipt) : [],
        clockEnrolled,
        release,
      ),
    },
    coverage: "partial",
  };
}
