import { parseJsonBytes } from "../provenance/admission.ts";
import { maxEvidenceBytes } from "../provenance/contract.ts";
import {
  dispatchDatasetDigest,
  receiptDataset,
  type DispatchCapturePolicyV1,
  type DispatchReceiptV1,
} from "./capture-evidence.ts";
import { dispatchSha256 } from "./capture-projection.ts";
import {
  lineageObservation,
  type LineageObservationV1,
  type LineagePolicyV1,
} from "./lineage-observation.ts";

type ReadFailure = "missing" | "unreadable" | "not_regular" | "too_large";
export type LineageEvidenceDisposition =
  | ReadFailure
  | "evidence_too_large"
  | "revoked"
  | "locator_digest_mismatch"
  | "malformed_json"
  | "unsupported_or_invalid_schema"
  | "policy_unavailable"
  | "operator_pin_missing"
  | "unrelated_capture"
  | "receipt_unavailable"
  | "dataset_binding_mismatch"
  | "capture_reference_mismatch"
  | "admitted";
export type LineageEvidenceInput = {
  expectedDigest?: string;
} & ({ bytes: Uint8Array } | { readError: ReadFailure });
export interface AdmittedCaptureReceipt {
  receipt: DispatchReceiptV1;
  digest: string;
}

type ScopeMismatch = "dataset_binding_mismatch" | "capture_reference_mismatch";
type LineageAdmission = {
  digest: string | null;
  disposition: LineageEvidenceDisposition;
  blocking: boolean;
  admitted?: AdmittedLineage;
  rejection?: { candidateId: string; digest: string; reason: ScopeMismatch };
};

export function admitLineageEvidence(
  input: LineageEvidenceInput,
  captureId: string,
  receipts: readonly AdmittedCaptureReceipt[],
  capturePolicy: DispatchCapturePolicyV1 | undefined,
  policy: LineagePolicyV1 | undefined,
): LineageAdmission {
  const finish = (
    digest: string | null,
    disposition: LineageEvidenceDisposition,
    blocking = false,
  ) => ({
    digest,
    disposition,
    blocking,
  });
  if ("readError" in input) {
    const pinned =
      input.expectedDigest !== undefined &&
      policy?.pins.includes(input.expectedDigest) &&
      !policy.revokedDigests.includes(input.expectedDigest);
    return finish(
      input.expectedDigest ?? null,
      input.readError,
      Boolean(pinned && input.readError !== "missing"),
    );
  }
  if (input.bytes.length > maxEvidenceBytes)
    return finish(
      null,
      "evidence_too_large",
      Boolean(
        input.expectedDigest &&
        policy?.pins.includes(input.expectedDigest) &&
        !policy.revokedDigests.includes(input.expectedDigest),
      ),
    );
  const bytes = new Uint8Array(input.bytes);
  const digest = dispatchSha256(bytes);
  if (policy?.revokedDigests.includes(digest)) return finish(digest, "revoked");
  const pinned = policy?.pins.includes(digest) ?? false;
  if (input.expectedDigest !== undefined && input.expectedDigest !== digest)
    return finish(
      digest,
      "locator_digest_mismatch",
      pinned ||
        Boolean(
          policy?.pins.includes(input.expectedDigest) &&
          !policy.revokedDigests.includes(input.expectedDigest),
        ),
    );
  let json: unknown;
  try {
    json = parseJsonBytes(bytes);
  } catch {
    return finish(digest, "malformed_json", pinned);
  }
  const parsed = lineageObservation.safeParse(json);
  if (!parsed.success) return finish(digest, "unsupported_or_invalid_schema", pinned);
  if (!policy || !capturePolicy) return finish(digest, "policy_unavailable");
  if (!pinned) return finish(digest, "operator_pin_missing");
  const observation = parsed.data;
  if (observation.captureId !== captureId) return finish(digest, "unrelated_capture");
  const receipt = receipts.find((item) => item.digest === observation.receiptDigest)?.receipt;
  if (!receipt) return finish(digest, "receipt_unavailable");
  // Keep the pinned contradiction scoped to its subject and discard its row projections.
  const rejectScope = (reason: ScopeMismatch) => ({
    ...finish(digest, reason),
    rejection: { candidateId: observation.candidateId, digest, reason },
  });
  if (
    receipt.event.captureId !== observation.captureId ||
    receipt.event.epochId !== observation.epochId ||
    receipt.event.rowRef !== observation.rowRef
  )
    return rejectScope("capture_reference_mismatch");
  const dataset = receiptDataset(capturePolicy, receipt);
  if (
    !dataset ||
    dataset.id !== observation.datasetId ||
    dispatchDatasetDigest(dataset) !== observation.datasetBinding
  )
    return rejectScope("dataset_binding_mismatch");
  return { ...finish(digest, "admitted"), admitted: { digest, observation, receipt } };
}

export type AdmittedLineage = {
  digest: string;
  observation: LineageObservationV1;
  receipt: DispatchReceiptV1;
};
