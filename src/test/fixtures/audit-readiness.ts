import type { VerificationPolicyV1, EvidenceKind } from "@/entities/provenance/contract";
import { sha256 } from "@/entities/provenance/contract";
import {
  occurrenceKey,
  readinessManifestVersion,
  operatorChecks,
  type AuditManifest,
  type AuditEvidenceKind,
} from "@/entities/provenance/readiness-contract";
import {
  dispatchDatasetDigest,
  type DispatchReceiptV1,
} from "@/entities/dispatch/capture-evidence";
import type { LineageObservationV1 } from "@/entities/dispatch/lineage-observation";
import { dispatchSha256 } from "@/entities/dispatch/capture-projection";
import {
  containerId,
  engineId,
  fixtureId,
  dataset,
  policyFor,
  capturedAt,
  fixtureEvidence,
} from "./dispatch-capture";

export const fixtureImage = dispatchSha256("execution image");
const start = "2026-03-01T10:00:00.010203040Z";
const repo = "https://example.test/owner/fixture";
const artifact = (id: string) => ({ kind: "docker_engine_image_id", id });
const engine = { id: engineId, context: "fixture" };
const deploymentEngine = {
  ...engine,
  kind: "docker_engine",
  os: "linux",
  transport: "unix_socket",
};
const projectScope = { project: "fixture", service: "app" };

function build(imageId = fixtureImage, commit = "1".repeat(40)) {
  const tree = "2".repeat(40);
  const buildId = dispatchSha256(`${commit}:${tree}`).slice(7, 39);
  return {
    schemaVersion: "build-observation-1.0.0",
    authority: "operator_observation",
    state: "observed",
    attemptId: fixtureId(5),
    observedAt: "2026-03-01T09:00:00.000Z",
    source: { repository: repo, commit, tree },
    context: {
      kind: "git_archive_tar_stdin",
      digest: dispatchSha256("archive"),
      byteLength: 4,
      dockerignoreDigest: null,
    },
    tools: {
      git: "git version 2.54.0.windows.1",
      dockerClient: "29.0.2",
      dockerServer: "29.0.2",
      buildx: "v0.38.1",
    },
    engine,
    buildId,
    tag: "fixture:mutable",
    result: { kind: "docker_build_iid", id: imageId },
    artifact: { ...artifact(imageId), platform: "linux/amd64" },
    labels: { state: "consistent", revision: commit, buildId },
    registryManifest: { state: "unavailable", reason: "not_observed" },
  };
}

function deployment(
  id: number,
  second: string,
  generationStart = start,
  container = containerId,
  imageId = fixtureImage,
) {
  const observationId = fixtureId(id);
  const observedAt = `2026-03-01T10:01:${second}.500Z`;
  const identity = { kind: "docker_container_id", id: container };
  const source = { kind: "docker_container_inspect", container: identity, observedAt };
  const createdAt = "2026-03-01T09:52:00.000000000Z";
  return {
    schemaVersion: "deployment-observation-1.0.0",
    observer: { name: "observe-deployment", version: "1.0.0" },
    authority: {
      kind: "operator_observation",
      engine: "trusted_local_docker",
      attestation: "none",
    },
    observationId,
    startedAt: `2026-03-01T10:01:${second}.000Z`,
    observedAt: `2026-03-01T10:01:${second}.900Z`,
    engine: deploymentEngine,
    scope: projectScope,
    intent: { kind: "operator_declared", artifact: artifact(imageId) },
    runtimeProfile: null,
    buildEvidence: { state: "not_observed", reason: "no_build_reference" },
    discovery: { state: "complete" },
    containers: [
      {
        container: identity,
        status: "running",
        actualArtifact: artifact(imageId),
        issues: [],
        createdAt,
        source,
        execution: {
          schemaVersion: "execution-observation-1.0.0",
          observationId: fixtureId(1000 + id),
          observedAt,
          container: identity,
          engine: deploymentEngine,
          scope: projectScope,
          status: "running",
          artifact: artifact(imageId),
          createdAt,
          startedAt: generationStart,
          generation: {
            kind: "docker_execution_generation_sha256_v1",
            id: dispatchSha256(JSON.stringify([engineId, container, generationStart])),
          },
          runtime: { state: "limited", reason: "profile_not_selected" },
          evidenceReferences: [{ kind: "deployment_observation", observationId }, source],
        },
      },
    ],
  };
}

const file = (kind: EvidenceKind, object: unknown) => ({
  kind,
  bytes: Buffer.from(JSON.stringify(object)),
});

export function releaseRecords() {
  const built = build();
  const buildDigest = sha256(file("build", built).bytes);
  const bindBuild = {
    state: "admitted",
    reference: {
      kind: "build_observation",
      schemaVersion: built.schemaVersion,
      attemptId: built.attemptId,
      evidence: {
        kind: "sha256_evidence_digest",
        digest: buildDigest,
        authority: "operator_supplied",
      },
      engine: { kind: "docker_engine", ...built.engine },
      artifact: built.artifact,
    },
  };
  return {
    built,
    before: { ...deployment(400, "01"), buildEvidence: bindBuild },
    after: { ...deployment(401, "03"), buildEvidence: bindBuild },
  };
}

export function afterRestart(container = containerId) {
  return deployment(
    402,
    "10",
    "2026-03-01T10:01:09.000000000Z",
    container,
    sha256("previous deployed image"),
  );
}

export const bytesOf = (record: unknown) => Buffer.from(JSON.stringify(record));
export const recordFile = (kind: AuditEvidenceKind, record: unknown) => ({
  kind,
  bytes: bytesOf(record),
});
type RecordFile = ReturnType<typeof recordFile>;

export function auditBundle(
  receipt: DispatchReceiptV1,
  lineage: LineageObservationV1[],
  supplied: RecordFile[],
  edit?: (
    manifest: AuditManifest,
    policies: {
      release: VerificationPolicyV1;
      capture: ReturnType<typeof policyFor>;
      lineage: {
        schemaVersion: string;
        authority: string;
        pins: string[];
        revokedDigests: string[];
      };
    },
  ) => void,
) {
  const { event } = receipt;
  const { built, before, after } = releaseRecords();
  const baseline = [
    recordFile("build", built),
    recordFile("deployment", before),
    recordFile("deployment", after),
    fixtureEvidence("receipt", receipt),
    ...lineage.map((record) => recordFile("lineage", record)),
    ...supplied,
  ];
  const pins = baseline.map(({ kind, bytes }) => ({ kind, digest: sha256(bytes) }));
  const files = new Map(baseline.map(({ bytes }) => [sha256(bytes), bytes]));
  const release: VerificationPolicyV1 = {
    schemaVersion: "provenance-policy-1.0.0",
    id: "fixture",
    revision: 1,
    authority: "operator_observation",
    repositories: [repo],
    engineIds: [engineId],
    evidenceSchemas: [
      "build-observation-1.0.0",
      "deployment-observation-1.0.0",
      "execution-observation-1.0.0",
    ],
    deploymentObservers: ["observe-deployment@1.0.0"],
    artifactKinds: ["docker_engine_image_id"],
    pins: pins.flatMap(({ kind, digest }) =>
      kind === "build" || kind === "deployment" ? [{ kind, digest }] : [],
    ),
  };
  const capture = policyFor(
    baseline.flatMap(({ kind, bytes }) =>
      kind === "receipt" || kind === "row" ? [{ kind, bytes }] : [],
    ),
  );
  for (const stream of capture.enrollments[0]!.streams) stream.clock = "continuous_docker_host_utc";
  const policies = {
    release,
    capture,
    lineage: {
      schemaVersion: "claim-lineage-policy-1.0.0",
      authority: "operator_observation",
      pins: pins.filter(({ kind }) => kind === "lineage").map(({ digest }) => digest),
      revokedDigests: [],
    },
  };
  const targets = new Map<string, AuditManifest["scope"]["candidates"][number]>();
  for (const sample of lineage) {
    if (
      sample.snapshot.state !== "observed" ||
      sample.snapshot.dispatch.lineage.state !== "present" ||
      !sample.claim
    )
      continue;
    const target = targets.get(sample.candidateId) ?? {
      candidateId: sample.candidateId,
      processingAttemptId: sample.snapshot.dispatch.lineage.value.attempt.attemptId,
      claims: [],
      moves: [],
    };
    if (
      !target.claims.some(
        ({ occurrence }) => occurrenceKey(occurrence) === occurrenceKey(sample.claim!),
      )
    )
      target.claims.push({ occurrence: sample.claim, expectation: "processing_lineage" });
    if (sample.movePeer) {
      target.claims.push({ occurrence: sample.movePeer, expectation: "analyst_occurrence" });
      target.moves.push([sample.claim, sample.movePeer]);
    }
    targets.set(sample.candidateId, target);
  }
  const save = (record: unknown) => {
    const bytes = bytesOf(record);
    const digest = sha256(bytes);
    files.set(digest, bytes);
    return digest;
  };
  const manifest: AuditManifest = {
    schemaVersion: readinessManifestVersion,
    mode: "synthetic_rehearsal",
    scope: {
      captureId: event.captureId,
      epochId: event.epochId,
      datasetId: dataset.id,
      datasetBinding: dispatchDatasetDigest(dataset),
      engineId,
      containerId,
      imageId: fixtureImage,
      generationId: before.containers[0]!.execution.generation.id,
      buildAttemptId: built.attemptId,
      beforeDeploymentId: before.observationId,
      afterDeploymentId: after.observationId,
      enrolledAt: capturedAt,
      asOf: "2026-03-01T10:20:00.000Z",
      candidates: [...targets.values()],
    },
    policies: { release_policy: "", capture_policy: "", lineage_policy: "" },
    evidence: pins.map(({ kind, digest }) => ({
      kind,
      digest,
      source: kind === "row" || kind === "lineage" ? "mock_database" : "pure_fixture",
    })),
    preflight: Object.fromEntries(
      operatorChecks.map((key) => [key, "unavailable"]),
    ) as AuditManifest["preflight"],
  };
  edit?.(manifest, policies);
  manifest.policies = {
    release_policy: save(policies.release),
    capture_policy: save(policies.capture),
    lineage_policy: save(policies.lineage),
  };
  return { files, manifest, save };
}
