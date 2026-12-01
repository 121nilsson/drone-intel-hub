import {
  admitCaptureEvidence,
  assessDispatchCapture,
  type CaptureEvidenceInput,
} from "../dispatch/capture-assessment.ts";
import { receiptRecord, rowObservationRecord } from "../dispatch/capture-evidence.ts";
import { assessClaimLineage } from "../dispatch/lineage-assessment.ts";
import { lineageObservation } from "../dispatch/lineage-observation.ts";
import type { LineageEvidenceInput } from "../dispatch/lineage-admission.ts";
import { check, nanoseconds, result } from "./readiness-checks.ts";
import { occurrenceKey, type AuditManifest } from "./readiness-contract.ts";
import type { inventory } from "./readiness-inputs.ts";
import type { releaseChecks } from "./readiness-release.ts";

type Files = ReturnType<typeof inventory>["files"];
type Inventory = ReturnType<typeof inventory>;

function pinned<T>(files: Files, kind: string, parse: (json: unknown) => T | undefined) {
  return files.flatMap((file) => {
    if (file.kind !== kind || file.disposition !== "pinned" || !file.bytes) return [];
    const record = parse(file.json);
    return record ? [{ digest: file.digest, bytes: file.bytes, record }] : [];
  });
}

function latest<T extends { record: { observedAt: string } }>(files: T[]) {
  const cutoff = files
    .map(({ record }) => record.observedAt)
    .sort()
    .at(-1);
  return files.filter(({ record }) => record.observedAt === cutoff);
}

export function captureFiles(
  files: Files,
  scope: AuditManifest["scope"],
  policy: Inventory["capture"],
) {
  const receipts = pinned(files, "receipt", (json) => receiptRecord.safeParse(json).data);
  const targetReceipts = receipts.filter(
    ({ record }) => record.event.captureId === scope.captureId,
  );
  const knownDigests = new Set(targetReceipts.map(({ digest }) => digest));
  const rows = pinned(files, "row", (json) => rowObservationRecord.safeParse(json).data).filter(
    ({ record }) => record.captureId === scope.captureId || knownDigests.has(record.receiptDigest),
  );
  const toReceipt = ({
    bytes,
    digest,
  }: {
    bytes: Uint8Array;
    digest: string;
  }): CaptureEvidenceInput => ({ kind: "receipt", bytes, expectedDigest: digest });
  const toRow = ({
    bytes,
    digest,
  }: {
    bytes: Uint8Array;
    digest: string;
  }): CaptureEvidenceInput => ({ kind: "row", bytes, expectedDigest: digest });
  const receiptInputs = receipts.map(toReceipt);
  const inputs = [...receiptInputs, ...rows.map(toRow)];
  const admitted = inputs.map((input) => admitCaptureEvidence(input, policy));
  return { targetReceipts, knownDigests, rows, inputs, admitted, receiptInputs, toRow };
}

export function forwardChecks(
  scope: AuditManifest["scope"],
  inv: Inventory,
  files: ReturnType<typeof captureFiles>,
  release: ReturnType<typeof releaseChecks>,
) {
  const { targetReceipts, knownDigests, rows, inputs, admitted, receiptInputs, toRow } = files;
  const { captureId, epochId, datasetId, datasetBinding } = scope;
  const receiptDigests = targetReceipts.map(({ digest }) => digest);
  const rowDigests = rows.map(({ digest }) => digest);
  const rowEvidence = [...receiptDigests, ...rowDigests];
  const receiptByDigest = new Map(targetReceipts.map(({ digest, record }) => [digest, record]));
  const capture = assessDispatchCapture(captureId, inputs, inv.capture, release.execution);
  const currentRows = latest(rows).map(
    (row) =>
      assessDispatchCapture(captureId, [...receiptInputs, toRow(row)], inv.capture).predicates,
  );
  const receiptScope = targetReceipts.map(({ record }) => {
    const { event, stream } = record;
    if (
      event.epochId !== epochId ||
      stream.engineId !== scope.engineId ||
      stream.containerId !== scope.containerId
    )
      return result("conflicting", "receipt_stream_or_epoch_differs_from_scope");
    if (
      event.capturedAt < scope.enrolledAt ||
      event.capturedAt > record.observedAt ||
      record.dockerTimestamp < nanoseconds(scope.enrolledAt) ||
      record.dockerTimestamp > nanoseconds(record.observedAt) ||
      record.observedAt > scope.asOf
    )
      return result("invalid", "receipt_outside_enrollment_or_evaluation_window");
    if (record.excerptStatus !== "framed" || record.malformedCaptureLines > 0)
      return result("unavailable", "retained_excerpt_truncated_or_malformed");
    return result("corroborated", "receipt_matches_forward_window_and_enrolled_stream");
  });
  const enrollment = inv.capture?.enrollments.find((entry) => entry.epochId === epochId);
  const rowRevisions = new Map<string, string>();
  const rowScope = rows.map(({ record }) => {
    const receipt = receiptByDigest.get(record.receiptDigest);
    if (
      !receipt ||
      record.captureId !== captureId ||
      record.epochId !== epochId ||
      record.rowRef !== receipt.event.rowRef
    )
      return result("invalid", "row_receipt_reference_mismatch");
    if (record.datasetId !== datasetId || record.datasetBinding !== datasetBinding)
      return result("conflicting", "row_dataset_binding_mismatch");
    if (record.observedAt < receipt.observedAt || record.observedAt > scope.asOf)
      return result("invalid", "row_outside_observation_window");
    if (record.row.state === "found") {
      const row = JSON.stringify(record.row);
      const prior = rowRevisions.get(record.row.revision);
      if (prior !== undefined && prior !== row)
        return result("conflicting", "capture_rows_disagree_at_same_revision");
      rowRevisions.set(record.row.revision, row);
    }
    return result("corroborated", "row_matches_scoped_receipt_dataset_and_window");
  });
  const binding = capture.predicates.capture_execution_binding;
  const checks = [
    check(
      "capture_acceptance",
      captureId,
      "application_declaration",
      [receiptDigests.length ? result("declared", "optimistic_cache_acceptance") : undefined],
      receiptDigests,
      "optional",
    ),
    check(
      "capture_enrollment",
      captureId,
      "operator_observation",
      [
        ...receiptScope,
        inv.capture &&
        enrollment?.datasetId === datasetId &&
        enrollment.streams.some(
          ({ engineId, containerId, clock }) =>
            engineId === scope.engineId &&
            containerId === scope.containerId &&
            clock === "continuous_docker_host_utc",
        )
          ? result("corroborated", "operator_enrolled_dataset_stream_and_docker_clock")
          : result("unavailable", "operator_enrollment_or_clock_not_confirmed"),
        targetReceipts.length ? result("corroborated", "has_scoped_receipt") : undefined,
      ],
      receiptDigests,
    ),
    check(
      "capture_event_observed",
      captureId,
      "operator_observation",
      [capture.predicates.capture_event_observed],
      receiptDigests,
    ),
    check(
      "capture_execution_binding",
      captureId,
      "operator_observation",
      [
        binding,
        ...(binding.state === "corroborated" &&
        (binding.generationId !== scope.generationId || binding.artifactId !== scope.imageId)
          ? [result("conflicting", "capture_generation_or_image_differs_from_scope")]
          : []),
      ],
      [...receiptDigests, ...(binding.evidenceDigests ?? [])],
    ),
    check("capture_row_scope", captureId, "persisted_comparison", rowScope, rowEvidence),
    ...(
      ["capture_row_observed", "capture_projection_match", "capture_original_text_match"] as const
    ).map((predicate) =>
      check(
        predicate,
        captureId,
        "persisted_comparison",
        [capture.predicates[predicate], ...currentRows.map((row) => row[predicate])],
        rowEvidence,
      ),
    ),
  ];

  const lineageFiles = pinned(
    inv.files,
    "lineage",
    (json) => lineageObservation.safeParse(json).data,
  );
  const lineageInput = ({
    bytes,
    digest,
  }: {
    bytes: Uint8Array;
    digest: string;
  }): LineageEvidenceInput => ({ bytes, expectedDigest: digest });
  const lineage = assessClaimLineage(
    captureId,
    inputs,
    lineageFiles.map(lineageInput),
    inv.capture,
    inv.lineage,
  );
  checks.push(
    check(
      "capture_lineage_anchor",
      captureId,
      "persisted_comparison",
      [lineage.capture.capture_lineage_anchor],
      rowEvidence,
    ),
  );

  const single = new Map<string, ReturnType<typeof assessClaimLineage>>();
  for (const target of scope.candidates) {
    const { candidateId, processingAttemptId } = target;
    const candidate = lineage.candidates.find((entry) => entry.candidateId === candidateId);
    const relevant = lineageFiles.filter(
      ({ record }) =>
        record.candidateId === candidateId &&
        (record.captureId === captureId || knownDigests.has(record.receiptDigest)),
    );
    const evidence = [...rowEvidence, ...relevant.map(({ digest }) => digest)];
    const candidateScope = relevant.map(({ record }) => {
      const receipt = receiptByDigest.get(record.receiptDigest);
      if (
        !receipt ||
        record.captureId !== captureId ||
        record.epochId !== epochId ||
        record.rowRef !== receipt.event.rowRef
      )
        return result("invalid", "lineage_receipt_reference_mismatch");
      if (record.datasetId !== datasetId || record.datasetBinding !== datasetBinding)
        return result("conflicting", "lineage_dataset_binding_mismatch");
      if (record.observedAt < receipt.observedAt || record.observedAt > scope.asOf)
        return result("invalid", "lineage_outside_observation_window");
      return result("corroborated", "lineage_snapshot_matches_receipt_dataset_and_window");
    });
    const getSample = (sample: (typeof relevant)[number]) => {
      let report = single.get(sample.digest);
      if (!report) {
        report = assessClaimLineage(
          captureId,
          inputs,
          [lineageInput(sample)],
          inv.capture,
          inv.lineage,
        );
        single.set(sample.digest, report);
      }
      return report.candidates.find((entry) => entry.candidateId === candidateId);
    };
    const recent = latest(relevant).map(getSample);
    const attempt = latest(relevant).map(({ record }) => {
      const marker = record.snapshot.state === "observed" ? record.snapshot.dispatch.lineage : null;
      if (!marker || marker.state !== "present")
        return result("unavailable", "current_processing_attempt_not_observed");
      return marker.value.attempt.attemptId === processingAttemptId
        ? result("corroborated", "current_processing_attempt_matches_requested_attempt")
        : result("conflicting", "requested_processing_attempt_is_not_current");
    });
    checks.push(
      check(
        "lineage_snapshot_scope",
        candidateId,
        "persisted_comparison",
        candidateScope,
        evidence,
      ),
    );
    checks.push(
      check("processing_attempt_identity", candidateId, "persisted_comparison", attempt, evidence),
    );
    for (const predicate of ["candidate_row_observed", "candidate_dispatch_linkage"] as const) {
      checks.push(
        check(
          predicate,
          candidateId,
          "persisted_comparison",
          [candidate?.predicates[predicate], ...recent.map((item) => item?.predicates[predicate])],
          evidence,
        ),
      );
    }

    for (const { occurrence, expectation } of target.claims) {
      const key = occurrenceKey(occurrence);
      const subject = `${candidateId}/${key}`;
      const matches = (entry: typeof candidate) =>
        entry?.claims.find(({ claim }) => occurrenceKey(claim) === key);
      const current = latest(
        relevant.filter(({ record }) =>
          [record.claim, record.movePeer].some((claim) => claim && occurrenceKey(claim) === key),
        ),
      ).map((sample) => matches(getSample(sample)));
      const all = [matches(candidate), ...current];
      checks.push(
        check(
          "claim_occurrence_observed",
          subject,
          "persisted_comparison",
          all.map((item) => item?.predicates.claim_occurrence_observed),
          evidence,
        ),
      );
      const link = all.map((item) => item?.predicates.claim_candidate_lineage);
      if (expectation === "processing_lineage") {
        checks.push(
          check("claim_candidate_lineage", subject, "persisted_comparison", link, evidence),
        );
      } else {
        const types = all.map((item, index) => {
          const linked = link[index];
          if (linked && ["invalid", "conflicting"].includes(linked.state)) return linked;
          if (!item) return undefined;
          return item.kinds.length > 0 &&
            item.kinds.every((kind) => kind === "analyst_authored" || kind === "analyst_filed")
            ? result("corroborated", "analyst_occurrence_kind_observed")
            : result("conflicting", "requested_analyst_occurrence_kind_not_observed");
        });
        checks.push(
          check("analyst_occurrence_kind", subject, "persisted_comparison", types, evidence),
        );
        checks.push(
          check(
            "claim_candidate_lineage",
            subject,
            "persisted_comparison",
            link,
            evidence,
            "optional",
          ),
        );
      }
    }
    const pairKey = (
      pair:
        | AuditManifest["scope"]["candidates"][number]["moves"][number]
        | Parameters<typeof occurrenceKey>[0][],
    ) => JSON.stringify(pair.map(occurrenceKey).sort());
    for (const pair of target.moves) {
      const key = pairKey(pair);
      const sides = new Set(pair.map(occurrenceKey));
      const get = (entry: typeof candidate) =>
        entry?.moves.find(({ pair }) => pairKey(pair) === key)?.analyst_move_relationship;
      const current = latest(
        relevant.filter(({ record }) =>
          [record.claim, record.movePeer].some((claim) => claim && sides.has(occurrenceKey(claim))),
        ),
      ).map((sample) => get(getSample(sample)));
      checks.push(
        check(
          "analyst_move_relationship",
          `${candidateId}/${key}`,
          "persisted_comparison",
          [get(candidate), ...current],
          evidence,
        ),
      );
    }
    checks.push(
      check(
        "processing_execution_binding",
        candidateId,
        "unsupported_claim",
        [result("unavailable", "analysis_execution_observer_unsupported")],
        [],
        "unsupported",
      ),
    );
  }

  return { checks, capture, lineage, admitted, targetReceipts, rows };
}
