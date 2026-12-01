import { compare, sorted, unique } from "./admission.ts";
import { digest, executionSchema, maxEvidenceBytes, verifier } from "./contract.ts";
import { captureFiles, forwardChecks } from "./readiness-forward.ts";
import { check, result } from "./readiness-checks.ts";
import {
  auditManifest,
  occurrenceKey,
  operatorChecks,
  pinKey,
  readinessManifestVersion,
  readinessReportVersion,
  type Check,
  type LocalRead,
} from "./readiness-contract.ts";
import { inspectFile, inventory } from "./readiness-inputs.ts";
import { releaseChecks } from "./readiness-release.ts";
import { receiptRecord, rowObservationRecord } from "../dispatch/capture-evidence.ts";
import { lineageObservation } from "../dispatch/lineage-observation.ts";

const unsupported = [
  "source_authenticity_and_claim_truth",
  "adapter_execution_and_ingest_completeness",
  "continuous_or_current_runtime_and_full_integrity",
  "historical_d5_e2_and_pre_enrollment_records",
  "registry_identity_and_cryptographic_attestation",
] as const;

export function assessAuditReadiness(manifestDigest: string, read: (digest: string) => LocalRead) {
  const expected = digest.safeParse(manifestDigest).data;
  if (!expected)
    return {
      schemaVersion: readinessReportVersion,
      evaluationReference: null,
      manifest: { file: null, actualDigest: null, disposition: "invalid_expected_manifest_digest" },
      readiness: "not_ready" as const,
      reasons: ["invalid_expected_manifest_digest"],
    };
  const {
    bytes: _bytes,
    json,
    ...manifestFile
  } = inspectFile(expected, read(expected), readinessManifestVersion);
  const manifest = auditManifest.safeParse(json).data;
  const base = {
    schemaVersion: readinessReportVersion,
    evaluationReference: manifestDigest,
    manifest: {
      ...manifestFile,
      disposition: manifest
        ? "configured"
        : manifestFile.disposition === "bytes_matched"
          ? "invalid_manifest"
          : manifestFile.disposition,
    },
  };
  if (!manifest)
    return {
      ...base,
      readiness: "not_ready" as const,
      reasons: ["pinned_manifest_unavailable_or_invalid"],
    };

  const inv = inventory(manifest, read);
  const scope = {
    ...manifest.scope,
    candidates: [...manifest.scope.candidates]
      .sort((a, b) => compare(a.candidateId, b.candidateId))
      .map((item) => ({
        ...item,
        claims: unique(item.claims, ({ occurrence }) => occurrenceKey(occurrence)),
        moves: unique(
          item.moves.map((pair): typeof pair =>
            occurrenceKey(pair[0]) < occurrenceKey(pair[1]) ? pair : [pair[1], pair[0]],
          ),
          (pair) => JSON.stringify(pair),
        ),
      })),
  };
  const capture = captureFiles(inv.files, scope, inv.capture);
  const release = releaseChecks(
    scope,
    inv.files,
    inv.release,
    capture.targetReceipts.map(({ record }) => record.dockerTimestamp),
  );
  const forward = forwardChecks(scope, inv, capture, release);
  const releaseAudit = new Map(release.evidence.map((item) => [item.digest, item]));
  const captureAudit = new Map(forward.admitted.map((item) => [item.digest, item]));
  const lineageAudit = new Map(forward.lineage.evidence.map((item) => [item.digest, item]));
  const evidence = inv.files.map(({ bytes: _body, json, ...file }) => {
    const { digest, kind, disposition } = file;
    if (disposition !== "pinned") return { ...file, reasons: [disposition] };
    const releaseFile = releaseAudit.get(digest);
    if (releaseFile)
      return {
        ...file,
        disposition: releaseFile.state,
        reasons: releaseFile.reasons,
        issues: releaseFile.issues,
        conflicts: releaseFile.conflicts ?? [],
      };
    const shape =
      kind === "receipt"
        ? receiptRecord
        : kind === "row"
          ? rowObservationRecord
          : lineageObservation;
    if (!shape.safeParse(json).success)
      return { ...file, disposition: "invalid", reasons: ["invalid_evidence_schema"] };
    const captureFile = captureAudit.get(digest);
    const lineageFile = lineageAudit.get(digest);
    const admission =
      captureFile?.state === "corroborated"
        ? "admitted"
        : (captureFile?.state ?? lineageFile?.disposition ?? "outside_named_scope");
    return { ...file, disposition: admission, reasons: [captureFile?.reason ?? admission] };
  });
  const errors = evidence.filter(
    (file) =>
      inv.active.has(pinKey(file)) &&
      [
        "missing",
        "unreadable",
        "not_regular",
        "too_large",
        "unsafe_path",
        "digest_mismatch",
        "unsupported_or_invalid_schema",
        "malformed_json",
        "invalid",
      ].includes(file.disposition),
  );
  const inventoryCheck = check(
    "complete_active_pin_inventory",
    "policy_bundle",
    "operator_observation",
    [
      inv.missing.length ? result("unavailable", "active_policy_pins_omitted_from_manifest") : null,
      errors.length ? result("invalid", "active_pinned_file_missing_or_invalid") : null,
      inv.active.size > 0
        ? result("corroborated", "active_pin_inventory_checked")
        : result("unavailable", "no_active_pins"),
    ].filter((item) => item !== null),
    [...inv.files.filter((file) => inv.active.has(pinKey(file))), ...inv.missing].map(
      ({ digest }) => digest,
    ),
  );

  const operatorPreflight = operatorChecks.map((name) =>
    check(
      name,
      "operator_preflight",
      "operator_declaration",
      [
        manifest.preflight[name] === "operator_reviewed"
          ? result("declared", "operator_review_recorded_manual_confirmation")
          : result("unavailable", "operator_review_unavailable"),
      ],
      [manifestDigest],
      "required_manual",
    ),
  );
  const supported = [...release.checks, ...forward.checks].filter(
    ({ requirement }) => requirement !== "unsupported",
  );
  const checks: Check[] = [
    check(
      "pinned_policy_files",
      "policy_bundle",
      "operator_observation",
      inv.policies.map(({ disposition }) =>
        disposition === "configured"
          ? result("corroborated", "exact_operator_policy_configured")
          : result(disposition === "missing" ? "unavailable" : "invalid", disposition),
      ),
      inv.policies.map(({ expectedDigest }) => expectedDigest),
    ),
    inventoryCheck,
    ...release.checks,
    ...forward.checks,
    ...operatorPreflight,
    ...unsupported.map((name) =>
      check(
        name,
        "audit_limits",
        "unsupported_claim",
        [result("unavailable", "outside_supported_evidence_contracts")],
        [],
        "unsupported",
      ),
    ),
  ];
  const required = checks.filter(({ requirement }) => requirement === "required");
  const requiredStates = {
    corroborated: 0,
    conflicting: 0,
    invalid: 0,
    declared: 0,
    unavailable: 0,
  };
  for (const { state } of required) requiredStates[state]++;
  const sources = inv.files
    .filter((file) => inv.active.has(pinKey(file)))
    .map(({ kind, source }) => ({ kind, source }));
  const realSources = sources.every(
    ({ kind, source }) =>
      source === "operator_retained" ||
      (kind === "row" || kind === "lineage"
        ? source === "disposable_real_database"
        : source === "disposable_real_docker"),
  );
  const reasons = sorted([
    ...(manifest.mode === "synthetic_rehearsal"
      ? ["synthetic_rehearsal_cannot_grant_trial_readiness"]
      : []),
    ...(!realSources ? ["fixture_or_mock_evidence_cannot_grant_trial_readiness"] : []),
    ...(operatorPreflight.some(({ state }) => state === "unavailable")
      ? ["operator_preflight_incomplete"]
      : []),
    ...(required.some(({ state }) => state !== "corroborated")
      ? ["required_predicate_not_corroborated"]
      : []),
    ...(supported.some(
      ({ requirement, state }) =>
        requirement === "optional" && ["conflicting", "invalid"].includes(state),
    )
      ? ["optional_predicate_has_adverse_finding"]
      : []),
  ]);
  return {
    ...base,
    mode: manifest.mode,
    scope,
    versions: {
      releaseVerifier: verifier,
      executionObservation: executionSchema,
      captureAssessment: forward.capture.schemaVersion,
      lineageAssessment: forward.lineage.schemaVersion,
    },
    policyFiles: inv.policies,
    effectivePolicy: {
      release: inv.release.identity,
      capture: inv.capture?.schemaVersion ?? null,
      lineage: inv.lineage?.schemaVersion ?? null,
    },
    evidence,
    omittedActivePins: inv.missing,
    buildTools: release.builds,
    retainedCoverage: "partial" as const,
    coverage: { required: required.length, ...requiredStates },
    checks,
    retainedObservations: {
      receipts: forward.targetReceipts.map(({ digest, record }) => ({
        digest,
        dockerTimestamp: record.dockerTimestamp,
        observedAt: record.observedAt,
        excerptStatus: record.excerptStatus,
        excerptDigest: record.excerptDigest,
        lineDigest: record.lineDigest,
      })),
      dispatchRows: forward.rows.map(({ digest, record }) => ({
        digest,
        observedAt: record.observedAt,
        state: record.row.state,
        revision: record.row.state === "found" ? record.row.revision : null,
      })),
      lineage: forward.lineage.candidates
        .filter((candidate) =>
          scope.candidates.some(({ candidateId }) => candidateId === candidate.candidateId),
        )
        .map(({ candidateId, observations }) => ({
          candidateId,
          snapshots: observations.map(({ digest, observedAt, state, ...revisions }) => ({
            digest,
            observedAt,
            state,
            dispatchRevision: revisions.dispatchRevision ?? null,
            candidateRevision:
              revisions.candidate?.state === "found" ? revisions.candidate.revision : null,
            claimRevision:
              revisions.claimRevision && "revision" in revisions.claimRevision
                ? revisions.claimRevision.revision
                : null,
            movePeerRevision:
              revisions.movePeerRevision && "revision" in revisions.movePeerRevision
                ? revisions.movePeerRevision.revision
                : null,
          })),
        })),
    },
    integrations: {
      disposableRealDocker: sources.some(({ source }) => source === "disposable_real_docker")
        ? "operator_declared"
        : "not_run",
      disposableRealDatabase: sources.some(({ source }) => source === "disposable_real_database")
        ? "operator_declared"
        : "not_run",
      rollbackRestoreCleanup: "not_run",
    },
    maximumInputBytesPerFile: maxEvidenceBytes,
    readiness: reasons.length
      ? ("not_ready" as const)
      : ("ready_for_separately_authorized_trial" as const),
    reasons,
  };
}

export type AuditReadinessReport = ReturnType<typeof assessAuditReadiness>;
