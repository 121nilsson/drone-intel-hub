import { describe, expect, it } from "vitest";
import { assessDispatchCapture } from "@/entities/dispatch/capture-assessment";
import { dispatchSha256 } from "@/entities/dispatch/capture-projection";
import { verifyReleaseEvidence } from "@/entities/provenance/assessment";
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

function deployment(
  id: number,
  second: string,
  generationStart = start,
  container = containerId,
  imageId = image,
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
  if (trusted) {
    for (const stream of policy.enrollments[0]!.streams)
      stream.clock = "continuous_docker_host_utc";
  }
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

  it("preserves the Phase 2B conflict when an execution UUID is reused outside the capture bracket", () => {
    const restarted = deployment(407, "06", newStart);
    restarted.containers[0]!.execution.observationId = fixtureId(1400);
    const reused = file("deployment", restarted);
    const inputs = [before, after, reused, buildFile];
    const releasePolicy = phase2b(inputs);
    const expectedConflict = {
      reason: "execution_observation_conflict",
      evidence: [
        { kind: "deployment", id: fixtureId(400), digest: dispatchSha256(before.bytes) },
        { kind: "deployment", id: fixtureId(407), digest: dispatchSha256(reused.bytes) },
      ].sort((a, b) => a.digest.localeCompare(b.digest)),
    };
    const report = verifyReleaseEvidence(inputs, releasePolicy);
    expect(report.evidence).toHaveLength(4);
    expect(report.evidence.map(({ state }) => state)).toEqual(Array(4).fill("admitted"));
    const phase2bBracketEndpoint = report.assessments.find(
      ({ predicate, subject }) =>
        predicate === "execution_generation_consistency" &&
        subject.kind === "deployment_container" &&
        subject.observationId === fixtureId(400),
    );
    expect(phase2bBracketEndpoint).toMatchObject({
      state: "conflicting",
      conflicts: [expectedConflict],
    });

    const result = assess(inputs, true, [receipt], releasePolicy);
    expect(result).toMatchObject({
      state: "conflicting",
      reasons: ["execution_observation_conflict"],
      evidenceDigests: expectedConflict.evidence.map(({ digest }) => digest),
      conflicts: [expectedConflict],
    });
    expect(
      assess(
        [buildFile, reused, after, before, reused],
        true,
        [receipt],
        phase2b([...inputs, reused]),
      ),
    ).toEqual(result);
    const revoked = {
      ...releasePolicy,
      revoked: {
        digests: [],
        executionObservationIds: [],
        observations: [{ kind: "deployment" as const, id: fixtureId(407) }],
      },
    };
    expect(assess(inputs, true, [receipt], revoked)).toEqual(assess([before, after, buildFile]));
  });

  it("keeps a historical bracket through an unrelated restart and unrelated identity conflict", () => {
    const later = deployment(408, "06", newStart);
    const distinctRestart = file("deployment", later);
    const original = assess([before, after, buildFile]);
    expect(original.state).toBe("corroborated");
    expect(assess([distinctRestart, after, before, buildFile])).toEqual(original);
    const unrelated = deployment(409, "07", "2026-03-01T10:01:06.010203040Z");
    unrelated.containers[0]!.execution.observationId = later.containers[0]!.execution.observationId;
    expect(
      assess([distinctRestart, after, file("deployment", unrelated), before, buildFile]),
    ).toEqual(original);
  });

  it("uses a partial admitted observation to surface a UUID conflict across containers", () => {
    const restarted = deployment(410, "06", newStart, replicaId);
    restarted.containers[0]!.execution.observationId = fixtureId(1400);
    const partial = {
      ...restarted,
      discovery: { state: "partial", issues: ["inspection_incomplete"] },
    };
    const original = assess([before, after, buildFile]);
    expect(assess([before, after, file("deployment", partial), buildFile]).reasons).toEqual([
      "execution_observation_conflict",
    ]);
    restarted.containers[0]!.execution.generation.id = dispatchSha256("invalid generation");
    expect(assess([before, after, file("deployment", partial), buildFile])).toEqual(original);
    const partialEndpoint = { ...deployment(411, "03"), discovery: partial.discovery };
    expect(assess([before, file("deployment", partialEndpoint), buildFile]).state).toBe(
      "unavailable",
    );
  });

  it("allows identical evidence and Phase 2B-equivalent copies of a retained observation", () => {
    const reserialized = {
      ...before,
      bytes: Buffer.from(JSON.stringify(deployment(400, "01"), null, 2)),
    };
    const reserializedBuild = {
      ...buildFile,
      bytes: Buffer.from(JSON.stringify(build(), null, 2)),
    };
    const inputs = [reserializedBuild, before, after, before, buildFile, reserialized, after];
    const result = assess(inputs);
    expect(result).toMatchObject({
      state: "corroborated",
      generationId: deployment(400, "01").containers[0]?.execution.generation.id,
    });
    expect(assess([...inputs].reverse())).toEqual(result);
  });

  it("keeps an in-bracket revoked execution from influencing the historical inference", () => {
    const excluded = file("deployment", deployment(412, "02", "2026-03-01T10:01:01.010203040Z"));
    const all = [before, after, excluded, buildFile];
    const revoked = {
      ...phase2b(all),
      revoked: {
        digests: [],
        observations: [],
        executionObservationIds: [fixtureId(1412)],
      },
    };
    expect(assess(all).state).toBe("conflicting");
    expect(assess(all, true, [receipt], revoked)).toEqual(assess([before, after, buildFile]));
  });

  it("attributes a rollback to its own generation using the previously built image", () => {
    const newerImage = dispatchSha256("newer image");
    const upgraded = file(
      "deployment",
      deployment(413, "06", newStart, "e".repeat(64), newerImage),
    );
    const rollbackStart = "2026-03-01T10:01:07.010203040Z";
    const rollbackBefore = deployment(414, "08", rollbackStart, replicaId);
    const rollbackAfter = deployment(415, "10", rollbackStart, replicaId);
    const inputs = [
      before,
      after,
      buildFile,
      upgraded,
      file("deployment", rollbackBefore),
      file("deployment", rollbackAfter),
    ];
    expect(assess(inputs)).toEqual(assess([before, after, buildFile]));
    const rollbackReceipt = fixtureEvidence(
      "receipt",
      receiptFor(undefined, replicaId, "2026-03-01T10:01:09.123456789Z"),
    );
    expect(assess(inputs, true, [rollbackReceipt])).toMatchObject({
      state: "corroborated",
      artifactId: image,
      generationId: rollbackBefore.containers[0]?.execution.generation.id,
    });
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

  it("uses the Phase 2B build attempt conflict and preserves both pinned references", () => {
    const contradictory = file("build", build(dispatchSha256("other image")));
    const inputs = [before, after, buildFile, contradictory];
    const report = verifyReleaseEvidence(inputs, phase2b(inputs));
    const assessment = report.assessments.find(
      ({ predicate, subject }) =>
        predicate === "build_record_integrity" &&
        subject.kind === "build_attempt" &&
        subject.attemptId === fixtureId(5),
    );
    expect(assessment?.state).toBe("conflicting");
    expect(assess(inputs)).toMatchObject({
      state: "conflicting",
      reasons: ["build_attempt_conflict"],
      conflicts: assessment?.conflicts,
    });
    const unrelatedAttempt = inputs.map((input) =>
      input === contradictory
        ? file("build", { ...build(dispatchSha256("other image")), attemptId: fixtureId(7) })
        : input,
    );
    expect(assess(unrelatedAttempt)).toEqual(assess([before, after, buildFile]));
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
