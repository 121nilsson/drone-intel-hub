import {
  dispatchDatasetDigest,
  policyVersion,
} from "../../src/entities/dispatch/capture-evidence.ts";
import {
  auditManifest,
  operatorChecks,
  readinessManifestVersion,
} from "../../src/entities/provenance/readiness-contract.ts";
import { stopUnless } from "./contract.ts";
import { publishBytes, publishRecord } from "./evidence.mjs";

export function verifyLocalEvidence({
  directory,
  command,
  built,
  buildPin,
  before,
  after,
  restarted,
  stream,
  epochId,
  profile,
  primary,
  targets,
  rowPins,
  lineage,
  lineagePins,
  enrolledAt,
}) {
  const release = [
    { kind: "build", digest: buildPin.digest },
    ...[before, after, restarted].map(({ pin }) => ({ kind: "deployment", digest: pin.digest })),
  ];
  const capture = [
    ...targets.map(({ receiptDigest: digest }) => ({ kind: "receipt", digest })),
    ...rowPins.map(({ digest }) => ({ kind: "row", digest })),
  ];
  const policies = {
    release_policy: publishRecord(directory, {
      schemaVersion: "provenance-policy-1.0.0",
      id: "local-phase-2e",
      revision: 1,
      authority: "operator_observation",
      repositories: [built.source.repository],
      engineIds: [stream.engineId],
      evidenceSchemas: [
        "build-observation-1.0.0",
        "deployment-observation-1.0.0",
        "execution-observation-1.0.0",
      ],
      deploymentObservers: ["observe-deployment@1.0.0"],
      artifactKinds: ["docker_engine_image_id"],
      pins: release,
    }).digest,
    capture_policy: publishRecord(directory, {
      schemaVersion: policyVersion,
      authority: "operator_observation",
      datasets: [profile],
      enrollments: [
        {
          epochId,
          datasetId: profile.id,
          streams: [{ engineId: stream.engineId, containerId: stream.containerId }],
        },
      ],
      pins: capture,
    }).digest,
    lineage_policy: publishRecord(directory, {
      schemaVersion: "claim-lineage-policy-1.0.0",
      authority: "operator_observation",
      pins: lineagePins.map(({ digest }) => digest),
      revokedDigests: [],
    }).digest,
  };
  const manifest = auditManifest.parse({
    schemaVersion: readinessManifestVersion,
    mode: "synthetic_rehearsal",
    scope: {
      captureId: primary.receipt.event.captureId,
      epochId,
      datasetId: profile.id,
      datasetBinding: dispatchDatasetDigest(profile),
      engineId: stream.engineId,
      containerId: stream.containerId,
      imageId: built.artifact.id,
      generationId: before.execution.generation.id,
      buildAttemptId: built.attemptId,
      beforeDeploymentId: before.observation.observationId,
      afterDeploymentId: after.observation.observationId,
      enrolledAt,
      asOf: new Date().toISOString(),
      candidates: lineage.map(({ candidateId, snapshot, claim, movePeer }) => ({
        candidateId,
        processingAttemptId: snapshot.dispatch.lineage.value.attempt.attemptId,
        claims: [
          { occurrence: claim, expectation: "processing_lineage" },
          ...(movePeer ? [{ occurrence: movePeer, expectation: "analyst_occurrence" }] : []),
        ],
        moves: movePeer ? [[claim, movePeer]] : [],
      })),
    },
    policies,
    evidence: [
      ...[...release, ...capture.filter((entry) => entry.kind === "receipt")].map((entry) => ({
        ...entry,
        source: "disposable_real_docker",
      })),
      ...capture
        .filter((entry) => entry.kind === "row")
        .map((entry) => ({ ...entry, source: "disposable_real_database" })),
      ...lineagePins.map(({ digest }) => ({
        kind: "lineage",
        digest,
        source: "disposable_real_database",
      })),
    ],
    preflight: Object.fromEntries(operatorChecks.map((key) => [key, "unavailable"])),
  });
  function verify(input) {
    const manifestPin = publishRecord(directory, input);
    const bytes = command(
      process.execPath,
      [
        "scripts/audit-readiness.ts",
        "--input-dir",
        directory,
        "--manifest-digest",
        manifestPin.digest,
        "--json",
      ],
      { allowed: [2] },
    );
    const report = publishBytes(directory, bytes, "json");
    const output = JSON.parse(bytes.toString());
    stopUnless(
      output.readiness === "not_ready" && output.checks?.length,
      "readiness_report_incomplete",
    );
    return { manifest: manifestPin, report, output };
  }
  const complete = verify(manifest);
  const adverse = verify({
    ...manifest,
    evidence: manifest.evidence.filter(({ digest }) => digest !== rowPins[0].digest),
  });
  for (const predicate of [
    "capture_event_observed",
    "capture_row_observed",
    "capture_projection_match",
    "capture_original_text_match",
    "analyst_move_relationship",
  ]) {
    stopUnless(
      complete.output.checks.some(
        (check) => check.predicate === predicate && check.state === "corroborated",
      ),
      `${predicate}_not_corroborated`,
    );
  }
  stopUnless(
    adverse.output.checks.some(
      (check) =>
        check.predicate === "complete_active_pin_inventory" &&
        check.reasons.includes("active_policy_pins_omitted_from_manifest"),
    ) &&
      adverse.output.checks.some(
        (check) => check.predicate === "capture_row_observed" && check.state === "unavailable",
      ),
    "missing_row_pin_not_detected",
  );
  return {
    build: buildPin,
    deployments: [before.pin, after.pin, restarted.pin],
    receipts: targets.map(({ receiptDigest }) => receiptDigest),
    manifest: complete.manifest,
    readiness: complete.report,
    coverage: complete.output.coverage,
    missingRowManifest: adverse.manifest,
    missingRowReadiness: adverse.report,
  };
}
