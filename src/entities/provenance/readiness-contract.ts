import { z } from "zod";
import { captureTime } from "../dispatch/capture-contract.ts";
import { containerId, digest, engineId, uuid } from "./contract.ts";

export const readinessManifestVersion = "phase-2d-audit-manifest-1.0.0";
export const readinessReportVersion = "phase-2d-readiness-report-1.0.0";
export const maxAuditEvidence = 64;
export const policyKinds = ["release_policy", "capture_policy", "lineage_policy"] as const;
export const evidenceKinds = ["build", "deployment", "receipt", "row", "lineage"] as const;
export const inputKinds = [...policyKinds, ...evidenceKinds] as const;
export type InputKind = (typeof inputKinds)[number];
export type AuditEvidenceKind = (typeof evidenceKinds)[number];
export type Pin = { kind: AuditEvidenceKind; digest: string };
export const locator = (digest: string) => `sha256-${digest.slice(7)}.json`;
export const pinKey = ({ kind, digest }: { kind: InputKind; digest: string }) =>
  `${kind}:${digest}`;

export const operatorChecks = [
  "independent_immutable_custody",
  "docker_clock_and_log_window",
  "dataset_identity_tls_role_and_grants",
  "isolated_artifact_paths_and_redaction",
  "bounded_collection_and_no_clobber",
  "forward_only_scope_and_no_activation",
] as const;

export const occurrence = z
  .object({ droneRef: digest, specRef: digest, claimId: uuid.nullable() })
  .strict();
export type AuditOccurrence = z.infer<typeof occurrence>;
export const occurrenceKey = ({ droneRef, specRef, claimId }: AuditOccurrence) =>
  JSON.stringify([droneRef, specRef, claimId]);

const evidence = z
  .object({
    kind: z.enum(evidenceKinds),
    digest,
    source: z.enum([
      "pure_fixture",
      "mock_database",
      "disposable_real_database",
      "disposable_real_docker",
      "operator_retained",
    ]),
  })
  .strict();

const target = z
  .object({
    candidateId: uuid,
    processingAttemptId: uuid,
    claims: z
      .array(
        z
          .object({
            occurrence,
            expectation: z.enum(["processing_lineage", "analyst_occurrence"]),
          })
          .strict(),
      )
      .max(8),
    moves: z.array(z.tuple([occurrence, occurrence])).max(4),
  })
  .strict();

export const auditManifest = z
  .object({
    schemaVersion: z.literal(readinessManifestVersion),
    mode: z.enum(["synthetic_rehearsal", "operator_trial_candidate"]),
    scope: z
      .object({
        captureId: uuid,
        epochId: uuid,
        datasetId: uuid,
        datasetBinding: digest,
        engineId,
        containerId,
        imageId: digest,
        generationId: digest,
        buildAttemptId: uuid,
        beforeDeploymentId: uuid,
        afterDeploymentId: uuid,
        enrolledAt: captureTime,
        asOf: captureTime,
        candidates: z.array(target).min(1).max(8),
      })
      .strict(),
    policies: z
      .object({ release_policy: digest, capture_policy: digest, lineage_policy: digest })
      .strict(),
    evidence: z.array(evidence).max(maxAuditEvidence),
    preflight: z
      .object(
        Object.fromEntries(
          operatorChecks.map((key) => [key, z.enum(["operator_reviewed", "unavailable"])]),
        ) as Record<
          (typeof operatorChecks)[number],
          z.ZodEnum<["operator_reviewed", "unavailable"]>
        >,
      )
      .strict(),
  })
  .strict()
  .refine(({ scope, policies, evidence }) => {
    const policyDigests = Object.values(policies);
    const fileDigests = new Map(evidence.map((file) => [file.digest, file]));
    return (
      scope.enrolledAt < scope.asOf &&
      scope.beforeDeploymentId !== scope.afterDeploymentId &&
      new Set(policyDigests).size === policyDigests.length &&
      policyDigests.every((hash) => !fileDigests.has(hash)) &&
      evidence.every(({ digest, kind, source }) => {
        const selected = fileDigests.get(digest)!;
        return selected.kind === kind && selected.source === source;
      }) &&
      new Set(scope.candidates.map(({ candidateId }) => candidateId)).size ===
        scope.candidates.length &&
      scope.candidates.some(({ claims }) =>
        claims.some(({ expectation }) => expectation === "processing_lineage"),
      ) &&
      scope.candidates.every(
        ({ claims, moves }) =>
          new Set(claims.map(({ occurrence }) => occurrenceKey(occurrence))).size ===
            claims.length &&
          moves.every(([left, right]) => occurrenceKey(left) !== occurrenceKey(right)) &&
          new Set(moves.map((pair) => JSON.stringify(pair.map(occurrenceKey).sort()))).size ===
            moves.length,
      )
    );
  });

export type AuditManifest = z.infer<typeof auditManifest>;
export type LocalRead =
  | { bytes: Uint8Array }
  | { readError: "missing" | "unreadable" | "not_regular" | "too_large" | "unsafe_path" };

export type CheckedState = "corroborated" | "conflicting" | "invalid" | "declared" | "unavailable";
export type Check = {
  predicate: string;
  requirement: "required" | "required_manual" | "optional" | "unsupported";
  authority:
    | "application_declaration"
    | "operator_declaration"
    | "operator_observation"
    | "persisted_comparison"
    | "unsupported_claim";
  subject: string;
  state: CheckedState;
  reasons: string[];
  evidence: string[];
};
