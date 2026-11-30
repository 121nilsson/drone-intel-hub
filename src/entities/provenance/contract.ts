import { createHash } from "node:crypto";
import { z } from "zod";

export const buildSchema = "build-observation-1.0.0";
export const deploymentSchema = "deployment-observation-1.0.0";
export const executionSchema = "execution-observation-1.0.0";
export const policySchema = "provenance-policy-1.0.0";
export const verifier = "drone-intel-hub/phase-2b@1.0.1";
export const operatorAuthority = "operator_observation";
export const imageKind = "docker_engine_image_id";
export const runtimeProfile = "drone-intel-hub";
export const maxEvidenceBytes = 512 * 1024;
export const sha256 = (bytes: string | Uint8Array) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export const format = (pattern: RegExp) =>
  z.string().refine((value) => pattern.exec(value)?.[0] === value);
export const digest = format(/^sha256:[a-f0-9]{64}$/);
export const uuid = format(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
export const engineId = format(/^[a-zA-Z0-9:-]{12,128}$/);
export const contextName = format(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
export const containerId = format(/^[a-f0-9]{64}$/);
export const gitId = format(/^[a-f0-9]{40}$/);
export const buildId = format(/^[a-f0-9]{32}$/);
export const artifactIdentity = z.object({ kind: z.literal(imageKind), id: digest });
export const buildArtifact = artifactIdentity.extend({
  platform: format(/^[a-z0-9_]+\/[a-z0-9_]+$/),
});
export const containerIdentity = z.object({
  kind: z.literal("docker_container_id"),
  id: containerId,
});
export const repository = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.href === value &&
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        /^\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(url.pathname)
      );
    } catch {
      return false;
    }
  });

export const evidenceKind = z.enum(["build", "deployment"]);
export type EvidenceKind = z.infer<typeof evidenceKind>;
export const verificationPolicy = z
  .object({
    schemaVersion: z.literal(policySchema),
    id: format(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
    revision: z.number().int().positive().safe(),
    authority: z.literal(operatorAuthority),
    repositories: z.array(repository),
    engineIds: z.array(engineId),
    evidenceSchemas: z.array(z.enum([buildSchema, deploymentSchema, executionSchema])),
    deploymentObservers: z.array(z.literal("observe-deployment@1.0.0")),
    artifactKinds: z.array(z.literal(imageKind)),
    pins: z.array(z.object({ kind: evidenceKind, digest }).strict()),
    revoked: z
      .object({
        digests: z.array(digest),
        observations: z.array(z.object({ kind: evidenceKind, id: uuid }).strict()),
        executionObservationIds: z.array(uuid),
      })
      .strict()
      .optional(),
  })
  .strict();
export type VerificationPolicyV1 = z.input<typeof verificationPolicy>;

export type EvidenceInput = Readonly<{
  kind: EvidenceKind;
  expectedDigest?: string;
}> &
  (
    | Readonly<{ bytes: Uint8Array }>
    | Readonly<{ readError: "missing" | "unreadable" | "not_regular" | "too_large" }>
  );

export const buildPredicates = ["build_record_integrity", "build_artifact_identity"] as const;
export const deploymentPredicates = [
  "deployment_artifact_observed",
  "build_execution_artifact_match",
  "deployment_intent_match",
  "execution_generation_consistency",
  "runtime_profile_conformance",
] as const;
export type Predicate = (typeof buildPredicates)[number] | (typeof deploymentPredicates)[number];
export type Subject =
  | { kind: "build_attempt"; attemptId: string }
  | { kind: "deployment_container"; observationId: string; containerId: string };
export type AssessmentState =
  "unavailable" | "declared" | "corroborated" | "conflicting" | "invalid";
export type Problem = { state: "invalid" | "unavailable" | "declared"; reason: string };
export type EvidenceReference = { kind: EvidenceKind; digest: string; id: string };
export type Conflict = { reason: string; evidence: EvidenceReference[] };
export type PolicyIdentity = {
  schemaVersion: typeof policySchema;
  id: string;
  revision: number;
  digest: string;
};
export type AssessmentV1 = {
  schemaVersion: "provenance-assessment-1.0.0";
  verifier: typeof verifier;
  subject: Subject;
  predicate: Predicate;
  state: AssessmentState;
  reasons: string[];
  policy: PolicyIdentity | null;
  admittedEvidence: EvidenceReference[];
  conflicts: Conflict[];
  limitations: string[];
  facts?: {
    engineId: string;
    artifact?: z.infer<typeof artifactIdentity>;
    source?: { repository: string; commit: string; tree: string };
    scope?: { project: string; service: string };
    observedAt: string;
    generation?: { id: string; startedAt: string };
  };
};

export type EvidenceAudit = {
  kind: EvidenceKind;
  digest?: string;
  expectedDigest?: string;
  id?: string;
  state: "admitted" | Problem["state"];
  reasons: string[];
  issues: { containerId?: string; state: Problem["state"]; reason: string }[];
  conflicts?: Conflict[];
};

export type VerificationReportV1 = {
  schemaVersion: "provenance-verification-report-1.0.0";
  verifier: AssessmentV1["verifier"];
  policy: PolicyIdentity | null;
  policyProblem: string | null;
  evidence: EvidenceAudit[];
  assessments: AssessmentV1[];
};
