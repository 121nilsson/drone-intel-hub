import { describe, expect, it } from "vitest";
import { assessDispatchCapture } from "@/entities/dispatch/capture-assessment";
import { dispatchSha256 } from "@/entities/dispatch/capture-projection";
import type { VerificationPolicyV1, EvidenceKind } from "@/entities/provenance/contract";
import {
  captureId,
  containerId,
  engineId,
  fixtureEvidence,
  fixtureId,
  policyFor,
  receiptFor,
  replicaId,
} from "./fixtures/dispatch-capture";

const image = dispatchSha256("execution image");
const start = "2026-03-01T10:00:00.010203040Z";
const newStart = "2026-03-01T10:01:03.010203040Z";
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

function build(imageId = image, commit = "1".repeat(40)) {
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

function deployment(id: number, second: string, generationStart = start, container = containerId) {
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
    intent: { kind: "operator_declared", artifact: artifact(image) },
    runtimeProfile: null,
    buildEvidence: { state: "not_observed", reason: "no_build_reference" },
    discovery: { state: "complete" },
    containers: [
      {
        container: identity,
        status: "running",
        actualArtifact: artifact(image),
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
          artifact: artifact(image),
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
const before = file("deployment", deployment(400, "01"));
const after = file("deployment", deployment(401, "03"));
const buildFile = file("build", build());
const receipt = fixtureEvidence("receipt", receiptFor());

function phase2b(inputs: readonly ReturnType<typeof file>[]): VerificationPolicyV1 {
  return {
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
    pins: inputs.map(({ kind, bytes }) => ({ kind, digest: dispatchSha256(bytes) })),
  };
}

function assess(
  inputs: ReturnType<typeof file>[],
  trusted = true,
  receipts = [receipt],
  releasePolicy = phase2b(inputs),
) {
  const policy = policyFor(receipts);
  if (trusted) policy.enrollments[0]!.streams[0]!.clock = "continuous_docker_host_utc";
  return assessDispatchCapture(captureId, receipts, policy, { policy: releasePolicy, inputs })
    .predicates.capture_execution_binding;
}

describe("execution attribution with retained Docker fixtures", () => {
  it("binds a bracket with an exact engine, full container ID, generation and pinned image build", () => {
    const result = assess([before, after, buildFile]);
    expect(result).toMatchObject({
      state: "corroborated",
      artifactId: image,
      generationId: deployment(400, "01").containers[0]?.execution.generation.id,
    });
    expect(assess([buildFile, after, before, buildFile])).toEqual(result);
    expect(assess([before, after, buildFile], false).state).toBe("unavailable");
  });

  it("does not promote a tag match, an unpinned build, or a single deployment snapshot", () => {
    expect(assess([before, after, file("build", build(dispatchSha256("other image")))]).state).toBe(
      "unavailable",
    );
    expect(
      assess([before, after, buildFile], true, [receipt], phase2b([before, after])).state,
    ).toBe("unavailable");
    expect(assess([after, buildFile]).state).toBe("unavailable");
    expect(assess([before, after, buildFile], true, []).state).toBe("unavailable");
  });

  it("reports conflicting source identities for the same pinned build image", () => {
    const conflictingBuild = { ...build(image, "3".repeat(40)), attemptId: fixtureId(6) };
    expect(assess([before, after, buildFile, file("build", conflictingBuild)]).state).toBe(
      "conflicting",
    );
  });

  it("does not attribute logs across a restart, rollback, or replica substitution", () => {
    const restarted = file("deployment", deployment(402, "04", newStart));
    const replica = file("deployment", deployment(403, "03", start, replicaId));
    expect(assess([before, restarted, buildFile]).state).toBe("unavailable");
    expect(assess([before, replica, buildFile]).state).toBe("unavailable");
    expect(
      assess([restarted, file("deployment", deployment(404, "07", newStart)), buildFile]).state,
    ).toBe("unavailable");
    expect(
      assess([before, after, file("deployment", deployment(405, "03", newStart)), buildFile]).state,
    ).toBe("conflicting");
  });

  it("rejects malformed or revoked generation evidence and ambiguous late copies of a log line", () => {
    const invalid = deployment(406, "03");
    invalid.containers[0]!.execution.generation.id = dispatchSha256("manufactured generation");
    expect(assess([before, file("deployment", invalid), buildFile]).state).toBe("unavailable");
    const revoked = {
      ...phase2b([before, after, buildFile]),
      revoked: {
        digests: [],
        observations: [],
        executionObservationIds: [fixtureId(1401)],
      },
    };
    expect(assess([before, after, buildFile], true, [receipt], revoked).state).toBe("unavailable");
    const replay = fixtureEvidence(
      "receipt",
      receiptFor(undefined, containerId, "2026-03-01T10:02:50.123456789Z"),
    );
    expect(assess([before, after, buildFile], true, [receipt, replay]).state).toBe("unavailable");
  });
});
