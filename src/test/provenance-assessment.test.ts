import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { assess, verifyReleaseEvidence } from "../entities/provenance/assessment";
import type {
  EvidenceInput,
  EvidenceKind,
  Predicate,
  Subject,
  VerificationPolicyV1,
} from "../entities/provenance/contract";
// @ts-expect-error The native Phase 2A2 producer has no TypeScript declarations.
import { observeDeployment } from "../../scripts/lib/docker-observation.mjs";

const hash = (value: string | Uint8Array) =>
  `sha256:${createHash("sha256").update(value).digest("hex")}`;
const id = (number: number) => `12345678-1000-4000-8000-${number.toString(16).padStart(12, "0")}`;
const image = hash("image one");
const otherImage = hash("image two");
const engine = "fixture-engine-identity";
const otherEngine = "other-fixture-engine";
const container = "c".repeat(64);
const replica = "d".repeat(64);
const repo = "https://example.test/owner/fixture";
const commit = "1".repeat(40);
const tree = "2".repeat(40);
const start = "2026-03-01T10:00:00.123456789Z";
const profile = "drone-intel-hub";
const artifact = (id: string) => ({ kind: "docker_engine_image_id", id });

function build(attempt = 1, imageId = image, engineId = engine) {
  const buildId = hash(`${commit}:${tree}`).slice(7, 39);
  return {
    schemaVersion: "build-observation-1.0.0",
    authority: "operator_observation",
    state: "observed",
    attemptId: id(attempt),
    observedAt: "2026-03-01T09:00:00.000Z",
    source: { repository: repo, commit, tree },
    context: {
      kind: "git_archive_tar_stdin",
      digest: hash("archive"),
      byteLength: 1024,
      dockerignoreDigest: null,
    },
    tools: {
      git: "git version 2.54.0.windows.1",
      dockerClient: "29.0.2",
      dockerServer: "29.0.2",
      buildx: "v0.38.1",
    },
    engine: { id: engineId, context: "build-alias" },
    buildId,
    tag: "fixture:mutable",
    result: { kind: "docker_build_iid", id: imageId },
    artifact: { ...artifact(imageId), platform: "linux/amd64" },
    labels: { state: "consistent", revision: commit, buildId },
    registryManifest: { state: "unavailable", reason: "not_observed" },
  };
}

function file(kind: EvidenceKind, object: unknown, pin = false) {
  const bytes = Buffer.from(`${JSON.stringify(object, null, 2)}\n`);
  return { kind, bytes, ...(pin ? { expectedDigest: hash(bytes) } : {}) };
}

function deployment({
  sequence = 2,
  buildRecord = build(),
  containerId = container,
  startedAt = start,
  imageId = image,
  engineId = engine,
}: {
  sequence?: number;
  buildRecord?: ReturnType<typeof build>;
  containerId?: string;
  startedAt?: string;
  imageId?: string;
  engineId?: string;
} = {}) {
  const observationId = id(sequence);
  const scope = { project: "fixture-project", service: "app" };
  const dockerEngine = {
    kind: "docker_engine",
    id: engineId,
    context: "local",
    transport: "unix_socket",
    os: "linux",
  };
  const identity = { kind: "docker_container_id", id: containerId };
  const observedAt = "2026-03-01T10:01:00.000Z";
  const createdAt = "2026-03-01T09:59:59.000000000Z";
  const source = { kind: "docker_container_inspect", container: identity, observedAt };
  const deploymentReference = { kind: "deployment_observation", observationId };
  const execution = {
    schemaVersion: "execution-observation-1.0.0",
    observationId: id(sequence + 1000),
    observedAt,
    engine: dockerEngine,
    scope,
    container: identity,
    createdAt,
    startedAt,
    generation: {
      kind: "docker_execution_generation_sha256_v1",
      id: hash(JSON.stringify([engineId, containerId, startedAt])),
    },
    artifact: artifact(imageId),
    status: "running",
    runtime: {
      profile,
      state: "assessed",
      findings: false,
      startup: "matches_profile",
      executionConfig: "standard",
      mounts: { state: "assessed", codeOverlays: 0, configurationOrData: 0, other: 0, unknown: 0 },
    },
    evidenceReferences: [deploymentReference, source] satisfies [
      typeof deploymentReference,
      typeof source,
    ],
  };
  const sample = {
    container: identity,
    source,
    createdAt,
    status: "running",
    actualArtifact: execution.artifact,
    comparison: { state: "match" },
    buildRelationship: { state: "match" },
    execution,
    issues: [] as string[],
  };
  const record = {
    schemaVersion: "deployment-observation-1.0.0",
    observer: { name: "observe-deployment", version: "1.0.0" },
    authority: {
      kind: "operator_observation",
      engine: "trusted_local_docker",
      attestation: "none",
    },
    observationId,
    startedAt: "2026-03-01T10:00:59.000Z",
    observedAt: "2026-03-01T10:01:01.000Z",
    engine: dockerEngine,
    scope,
    intent: { kind: "operator_declared", artifact: artifact(image) },
    runtimeProfile: profile,
    buildEvidence: {
      state: "admitted",
      reference: {
        kind: "build_observation",
        schemaVersion: buildRecord.schemaVersion,
        attemptId: buildRecord.attemptId,
        evidence: {
          kind: "sha256_evidence_digest",
          authority: "operator_supplied",
          digest: hash(file("build", buildRecord).bytes),
        },
        engine: { kind: "docker_engine", ...buildRecord.engine },
        artifact: buildRecord.artifact,
      },
    },
    discovery: { state: "complete" },
    containers: [sample],
  };
  return { record, sample, execution };
}

function policy(inputs: readonly ReturnType<typeof file>[] = []): VerificationPolicyV1 {
  return {
    schemaVersion: "provenance-policy-1.0.0",
    id: "fixture-policy",
    revision: 1,
    authority: "operator_observation",
    repositories: [repo],
    engineIds: [engine, otherEngine],
    evidenceSchemas: [
      "build-observation-1.0.0",
      "deployment-observation-1.0.0",
      "execution-observation-1.0.0",
    ],
    deploymentObservers: ["observe-deployment@1.0.0"],
    artifactKinds: ["docker_engine_image_id"],
    pins: inputs.map(({ kind, bytes }) => ({ kind, digest: hash(bytes) })),
  };
}

const buildSubject = { kind: "build_attempt", attemptId: id(1) } as const;
const deploymentSubject = {
  kind: "deployment_container",
  observationId: id(2),
  containerId: container,
} as const;
const selected = (
  inputs: ReturnType<typeof file>[],
  predicate: Predicate,
  subject: Subject = deploymentSubject,
  trust = policy(inputs),
) => assess(subject, predicate, inputs, trust);

function assessments(
  changes?: (fixture: ReturnType<typeof deployment>) => void,
  buildRecord = build(),
) {
  const fixture = deployment({ buildRecord });
  changes?.(fixture);
  const inputs = [file("build", buildRecord), file("deployment", fixture.record)];
  return (predicate: Predicate) => selected(inputs, predicate);
}

describe("retained evidence and operator policy", () => {
  it("admits both exact pins and corroborates seven scoped predicates", () => {
    const inputs = [file("build", build(), true), file("deployment", deployment().record, true)];
    const report = verifyReleaseEvidence(inputs, policy(inputs));
    expect(report.assessments).toHaveLength(7);
    expect(report.assessments.map(({ state }) => state)).toEqual(Array(7).fill("corroborated"));
    expect(report.evidence).toMatchObject([
      { kind: "build", state: "admitted", reasons: ["operator_policy_pin_matched"] },
      { kind: "deployment", state: "admitted", reasons: ["operator_policy_pin_matched"] },
    ]);
    expect(
      report.assessments.find(({ predicate }) => predicate === "build_execution_artifact_match"),
    ).toMatchObject({
      admittedEvidence: inputs.map(({ kind, bytes }) => ({ kind, digest: hash(bytes) })),
      reasons: ["build_execution_artifact_matched"],
      limitations: expect.arrayContaining([
        "no_dispatch_or_adapter_attribution",
        "engine_local_image_only",
      ]),
      facts: { engineId: engine, artifact: artifact(image), generation: { startedAt: start } },
    });
    expect(selected(inputs, "build_artifact_identity", buildSubject).facts?.source).toEqual({
      repository: repo,
      commit,
      tree,
    });
  });

  it("distinguishes missing builds and deployments and keeps incomplete input in the audit", () => {
    const onlyDeployment = [file("deployment", deployment().record)];
    const onlyBuild = [file("build", build())];
    expect(selected(onlyDeployment, "build_execution_artifact_match")).toMatchObject({
      state: "unavailable",
      reasons: ["referenced_build_evidence_missing"],
    });
    for (const [inputs, kind] of [
      [onlyDeployment, "build"],
      [onlyBuild, "deployment"],
    ] as const) {
      expect(verifyReleaseEvidence(inputs, policy(inputs)).evidence).toContainEqual(
        expect.objectContaining({
          kind,
          state: "unavailable",
          reasons: [`${kind}_evidence_missing`],
        }),
      );
    }
    expect(assess(buildSubject, "build_record_integrity", [], policy())).toMatchObject({
      state: "unavailable",
      reasons: ["subject_evidence_missing"],
    });
  });

  it.each(["wrong digest", "mutated bytes"])(
    "reports %s as invalid without admitting it",
    (mode) => {
      const original = file("build", build(), true);
      const input =
        mode === "wrong digest"
          ? { ...original, expectedDigest: hash("wrong") }
          : { ...original, bytes: Buffer.concat([original.bytes, Buffer.from(" ")]) };
      expect(verifyReleaseEvidence([input], policy([original])).evidence[0]).toMatchObject({
        state: "invalid",
        reasons: ["evidence_digest_mismatch"],
        expectedDigest: input.expectedDigest,
        digest: hash(input.bytes),
      });
    },
  );

  it.each(["{", '{"attemptId":1,"attempt\\u0049d":2}', Buffer.from([0xff])])(
    "rejects malformed, ambiguous or non-UTF-8 JSON (%j)",
    (text) => {
      const input = { kind: "build" as const, bytes: Buffer.from(text as string) };
      expect(verifyReleaseEvidence([input], policy([input])).evidence[0]).toMatchObject({
        state: "invalid",
        reasons: ["malformed_evidence_json"],
      });
    },
  );

  it("distinguishes unknown versions, disallowed known schemas and missing required IDs", () => {
    const unknown = file("build", { ...build(), schemaVersion: "build-observation-2.0.0" });
    const incomplete = file("build", { ...build(), attemptId: undefined });
    expect(
      verifyReleaseEvidence([unknown, incomplete], policy([unknown, incomplete])).evidence,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: "unavailable", reasons: ["unsupported_evidence_schema"] }),
        expect.objectContaining({ state: "invalid", reasons: ["invalid_build_record"] }),
      ]),
    );
    const inputs = [file("deployment", deployment().record)];
    expect(
      selected(inputs, "execution_generation_consistency", deploymentSubject, {
        ...policy(inputs),
        evidenceSchemas: ["deployment-observation-1.0.0"],
      }),
    ).toMatchObject({ state: "unavailable", reasons: ["execution_schema_disallowed"] });
  });

  it("never promotes a caller digest, embedded digest, matched labels or admitted declaration to a policy pin", () => {
    const unpinned = [
      file("build", { ...build(), expectedDigest: hash("self asserted") }, true),
      file("deployment", deployment().record, true),
    ];
    const untrustedPolicy = policy([]);
    const report = verifyReleaseEvidence(unpinned, untrustedPolicy);
    expect(report.assessments.every(({ state }) => state === "declared")).toBe(true);
    expect(report.assessments.every(({ admittedEvidence }) => admittedEvidence.length === 0)).toBe(
      true,
    );
    expect(report.evidence.map(({ reasons }) => reasons)).toEqual([
      ["evidence_pin_missing"],
      ["evidence_pin_missing"],
    ]);
    const trustOnlyDeployment = [file("build", build()), unpinned[1]!];
    expect(
      selected(
        trustOnlyDeployment,
        "build_execution_artifact_match",
        deploymentSubject,
        policy([unpinned[1]!]),
      ),
    ).toMatchObject({ state: "declared", reasons: ["evidence_pin_missing"] });
    expect(verifyReleaseEvidence(unpinned).policyProblem).toBe("policy_missing");
  });

  it("rejects a tampered deployment even when the caller provides its newly computed digest", () => {
    const original = file("deployment", deployment().record);
    const altered = deployment({ imageId: otherImage });
    const forged = file("deployment", altered.record, true);
    const report = verifyReleaseEvidence([forged], policy([original]));
    expect(report.assessments.every(({ state }) => state === "declared")).toBe(true);
    expect(report.evidence[1]).toMatchObject({
      state: "declared",
      reasons: ["evidence_pin_missing"],
    });
  });

  it.each([
    ["unsupported_policy_version", { schemaVersion: "provenance-policy-2.0.0" }],
    ["invalid_policy_configuration", { authority: "self_reported" }],
    ["invalid_policy_configuration", { embeddedEvidenceTrusted: true }],
  ])("closes admission for %s", (code, override) => {
    const inputs = [file("build", build()), file("deployment", deployment().record)];
    const report = verifyReleaseEvidence(inputs, { ...policy(inputs), ...override });
    expect(report.policyProblem).toBe(code);
    expect(report.assessments.every(({ state }) => state === "unavailable")).toBe(true);
  });

  it.each([
    [{ repositories: [] }, "build_artifact_identity", buildSubject, "build_repository_disallowed"],
    [
      { engineIds: [otherEngine] },
      "deployment_artifact_observed",
      deploymentSubject,
      "engine_disallowed",
    ],
    [
      { deploymentObservers: [] },
      "deployment_artifact_observed",
      deploymentSubject,
      "deployment_observer_disallowed",
    ],
    [
      { artifactKinds: [] },
      "deployment_artifact_observed",
      deploymentSubject,
      "artifact_kind_disallowed",
    ],
  ] as const)("enforces the configured allowlist %j", (override, predicate, subject, code) => {
    const inputs = [file("build", build()), file("deployment", deployment().record)];
    expect(assess(subject, predicate, inputs, { ...policy(inputs), ...override })).toMatchObject({
      state: "unavailable",
      reasons: [code],
    });
  });

  it("reassesses revocations deterministically while keeping historical reports intact", () => {
    const inputs = [file("build", build()), file("deployment", deployment().record)];
    const old = policy(inputs);
    const oldReport = verifyReleaseEvidence(inputs, old);
    const changed = {
      ...old,
      revision: 2,
      revoked: {
        digests: [hash(inputs[0]!.bytes)],
        observations: [],
        executionObservationIds: [],
      },
    };
    const newReport = verifyReleaseEvidence(inputs, changed);
    expect(newReport.policy?.revision).toBe(2);
    expect(newReport.policy?.digest).not.toBe(oldReport.policy?.digest);
    expect(newReport.evidence[0]).toMatchObject({
      state: "unavailable",
      reasons: ["evidence_revoked"],
    });
    expect(
      selected(inputs, "build_execution_artifact_match", deploymentSubject, changed),
    ).toMatchObject({
      state: "unavailable",
      reasons: ["evidence_revoked"],
      admittedEvidence: [expect.objectContaining({ kind: "deployment" })],
    });
    expect(verifyReleaseEvidence(inputs, old)).toEqual(oldReport);
    expect(oldReport.assessments.every(({ state }) => state === "corroborated")).toBe(true);
    const executionRevoked = {
      ...old,
      revision: 3,
      revoked: {
        digests: [],
        observations: [],
        executionObservationIds: [id(1002)],
      },
    };
    expect(
      selected(inputs, "execution_generation_consistency", deploymentSubject, executionRevoked),
    ).toMatchObject({ state: "unavailable", reasons: ["execution_evidence_revoked"] });
    expect(
      selected(inputs, "deployment_artifact_observed", deploymentSubject, executionRevoked).state,
    ).toBe("corroborated");
    const deploymentRevoked = {
      ...old,
      revision: 4,
      revoked: {
        digests: [],
        observations: [{ kind: "deployment" as const, id: id(2) }],
        executionObservationIds: [],
      },
    };
    expect(
      selected(inputs, "deployment_artifact_observed", deploymentSubject, deploymentRevoked),
    ).toMatchObject({ state: "unavailable", reasons: ["evidence_revoked"] });
  });
});

describe("reconstructed image and generation relationships", () => {
  it.each([
    [{ buildId: "9".repeat(32) }, "invalid", "build_id_mismatch"],
    [{ result: { kind: "docker_build_iid", id: otherImage } }, "invalid", "build_iid_mismatch"],
    [
      { artifact: { kind: "oci_config_digest", id: image } },
      "unavailable",
      "unsupported_artifact_kind",
    ],
    [
      { source: { repository: repo, commit: commit.slice(0, 7), tree } },
      "invalid",
      "invalid_build_record",
    ],
  ])("checks identity rather than trusting build status (%j)", (override, state, reason) => {
    const inputs = [file("build", { ...build(), ...override })];
    expect(selected(inputs, "build_record_integrity", buildSubject)).toMatchObject({
      state,
      reasons: [reason],
    });
  });

  it("leaves an unobserved registry manifest outside the local artifact conclusion", () => {
    const result = selected([file("build", build())], "build_artifact_identity", buildSubject);
    expect(result.state).toBe("corroborated");
    expect(result.limitations).toContain("engine_local_image_only");
    expect(result.facts?.artifact?.kind).toBe("docker_engine_image_id");
  });

  it("recomputes image mismatch even if the stored intended and build comparisons say match", () => {
    const inputs = [
      file("build", build()),
      file("deployment", deployment({ imageId: otherImage }).record),
    ];
    expect(selected(inputs, "deployment_artifact_observed").state).toBe("corroborated");
    expect(selected(inputs, "deployment_intent_match")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_intent_image_mismatch"],
    });
    expect(selected(inputs, "build_execution_artifact_match")).toMatchObject({
      state: "conflicting",
      reasons: ["build_execution_image_mismatch"],
      conflicts: [
        {
          reason: "build_execution_image_mismatch",
          evidence: [
            expect.objectContaining({ kind: "build" }),
            expect.objectContaining({ kind: "deployment" }),
          ],
        },
      ],
    });
  });

  it("refuses a cross-engine join even when the raw image ID matches", () => {
    expect(
      assessments(undefined, build(1, image, otherEngine))("build_execution_artifact_match"),
    ).toMatchObject({ state: "unavailable", reasons: ["build_engine_scope_mismatch"] });
  });

  it.each([
    { attemptId: id(666) },
    { artifact: { ...artifact(otherImage), platform: "linux/amd64" } },
    { engine: { kind: "docker_engine", ...build().engine, context: "forged-alias" } },
  ])("binds the reference to the actual retained attempt (%j)", (changes) => {
    const inspect = assessments(({ record }) =>
      Object.assign(record.buildEvidence.reference, changes),
    );
    expect(inspect("build_execution_artifact_match")).toMatchObject({
      state: "invalid",
      reasons: ["build_reference_mismatch"],
    });
    expect(inspect("deployment_artifact_observed").state).toBe("corroborated");
  });

  it("does not link a build observed after the referenced execution sample", () => {
    const result = assessments(undefined, { ...build(), observedAt: "2026-03-01T10:09:00Z" });
    expect(result("build_execution_artifact_match")).toMatchObject({
      state: "invalid",
      reasons: ["build_observed_after_execution_sample"],
    });
  });

  it("distinguishes a stopped container's image from running execution", () => {
    const inspect = assessments(({ sample }) =>
      Object.assign(sample, { status: "exited", execution: null }),
    );
    expect(inspect("deployment_artifact_observed")).toMatchObject({
      state: "corroborated",
      reasons: ["container_stopped", "deployment_artifact_observed"],
    });
    expect(inspect("execution_generation_consistency")).toMatchObject({
      state: "unavailable",
      reasons: ["container_not_running"],
    });
    expect(inspect("build_execution_artifact_match").state).toBe("unavailable");
  });

  it("distinguishes image absence from a known contrary image", () => {
    const inspect = assessments(({ sample }) =>
      Object.assign(sample, {
        actualArtifact: null,
        execution: null,
        issues: ["container_image_unavailable"],
      }),
    );
    expect(inspect("deployment_artifact_observed")).toMatchObject({
      state: "unavailable",
      reasons: ["actual_image_unavailable"],
    });
    expect(inspect("deployment_intent_match").state).toBe("unavailable");
  });

  it.each([
    undefined,
    null,
    "2026-02-31T10:00:00.000000000Z",
    "0001-01-01T00:00:00.000000000Z",
    "2026-03-01T10:00:00.123456789+00:00",
    "2026-03-01T10:00:00.123Z",
    `${start}\n`,
  ])("rejects missing, invalid or noncanonical execution start %j", (startedAt) => {
    const inspect = assessments(({ execution }) => Object.assign(execution, { startedAt }));
    expect(inspect("execution_generation_consistency")).toMatchObject({
      state: "invalid",
      reasons: ["execution_start_invalid"],
    });
    expect(inspect("deployment_artifact_observed").state).toBe("corroborated");
  });

  it("reports an explicitly unobtainable running start without making up a generation", () => {
    const inspect = assessments(({ sample }) =>
      Object.assign(sample, { execution: null, issues: ["container_start_unavailable"] }),
    );
    expect(inspect("execution_generation_consistency")).toMatchObject({
      state: "unavailable",
      reasons: ["execution_start_unavailable"],
    });
  });

  it("does not accept an embedded running execution when the same inspect reports no start", () => {
    const inspect = assessments(({ sample }) => {
      sample.issues.push("container_start_unavailable");
    });
    expect(inspect("execution_generation_consistency")).toMatchObject({
      state: "invalid",
      reasons: ["execution_sample_inconsistent"],
    });
    expect(inspect("runtime_profile_conformance").state).toBe("invalid");
    expect(inspect("deployment_artifact_observed").state).toBe("corroborated");
  });

  it.each([
    [
      "execution_generation_mismatch",
      { generation: { kind: "docker_execution_generation_sha256_v1", id: hash("wrong") } },
    ],
    ["execution_artifact_mismatch", { artifact: artifact(otherImage) }],
    ["execution_scope_mismatch", { scope: { project: "other-project", service: "app" } }],
    ["execution_container_mismatch", { container: { kind: "docker_container_id", id: replica } }],
    [
      "execution_reference_mismatch",
      {
        evidenceReferences: [
          { kind: "deployment_observation", observationId: id(300) },
          deployment().sample.source,
        ],
      },
    ],
    ["execution_engine_mismatch", { engine: { ...deployment().record.engine, id: otherEngine } }],
    ["execution_sample_inconsistent", { observedAt: "2026-03-01T10:00:01.000Z" }],
    ["invalid_execution_record", { status: "exited" }],
  ])("reports %s without masking the image observation", (reason, changes) => {
    const inspect = assessments(({ execution }) => Object.assign(execution, changes));
    expect(inspect("execution_generation_consistency")).toMatchObject({
      state: "invalid",
      reasons: [reason],
    });
    expect(inspect("deployment_artifact_observed").state).toBe("corroborated");
    expect(inspect("runtime_profile_conformance").state).toBe("invalid");
  });

  it("checks source and discovery scope independently of the stored complete marker", () => {
    const inspect = assessments(({ record }) => {
      record.containers.push({
        ...deployment({ containerId: replica }).sample,
        ...{
          source: null,
          status: null,
          actualArtifact: null,
          createdAt: null,
          execution: null,
          issues: ["compose_labels_missing_or_inconsistent"],
        },
      } as unknown as (typeof record.containers)[number]);
      Object.assign(record.discovery, {
        state: "partial",
        issues: ["candidate_inspection_incomplete"],
      });
    });
    expect(inspect("deployment_artifact_observed")).toMatchObject({
      state: "corroborated",
      limitations: expect.arrayContaining(["discovery_scope_incomplete"]),
    });
    const forged = deployment();
    Object.assign(forged.sample, {
      source: { ...forged.sample.source, container: { kind: "docker_container_id", id: replica } },
    });
    const inputs = [file("deployment", forged.record)];
    const report = verifyReleaseEvidence(inputs, policy(inputs));
    expect(selected(inputs, "deployment_artifact_observed")).toMatchObject({
      state: "invalid",
      reasons: ["container_inspect_reference_mismatch"],
    });
    expect(report.evidence[1]?.issues).toContainEqual({
      reason: "discovery_summary_inconsistent",
      state: "invalid",
    });
  });

  it("rejects a complete discovery marker with contradictory partial-discovery fields", () => {
    const forged = deployment();
    Object.assign(forged.record.discovery, { issues: ["container_membership_changed"] });
    const input = file("deployment", forged.record);
    const report = verifyReleaseEvidence([input], policy([input]));
    expect(report.assessments).toEqual([]);
    expect(report.evidence).toContainEqual(
      expect.objectContaining({ state: "invalid", reasons: ["invalid_deployment_envelope"] }),
    );
  });

  it("declines runtime on identity-only inspection and shows unsupported configuration separately", () => {
    const fallback = assessments(({ execution }) =>
      Object.assign(execution.runtime, {
        state: "limited",
        startup: "unavailable",
        executionConfig: "unavailable",
        mounts: { state: "unavailable" },
      }),
    );
    expect(fallback("execution_generation_consistency").state).toBe("corroborated");
    expect(fallback("runtime_profile_conformance")).toMatchObject({
      state: "unavailable",
      reasons: ["runtime_checks_unavailable"],
    });
    const unsupported = assessments(({ execution }) =>
      Object.assign(execution.runtime, {
        state: "limited",
        executionConfig: "unsupported",
      }),
    );
    expect(unsupported("deployment_artifact_observed").state).toBe("corroborated");
    expect(unsupported("runtime_profile_conformance")).toMatchObject({
      state: "unavailable",
      reasons: ["unsupported_runtime_configuration"],
    });
  });

  it.each([
    ["runtime_startup_mismatch", { startup: "differs_from_profile" }],
    [
      "runtime_code_overlay",
      { mounts: { ...deployment().execution.runtime.mounts, codeOverlays: 1 } },
    ],
  ])("reports %s independently of successful image evidence", (reason, checks) => {
    const inspect = assessments(({ execution }) =>
      Object.assign(execution.runtime, { ...checks, findings: true }),
    );
    expect(inspect("runtime_profile_conformance")).toMatchObject({
      state: "conflicting",
      reasons: [reason],
    });
    expect(inspect("deployment_artifact_observed").state).toBe("corroborated");
  });

  it("distinguishes a missing profile from an unknown one and a forged runtime success", () => {
    const none = assessments(({ record, execution }) => {
      Object.assign(record, { runtimeProfile: null });
      Object.assign(execution, { runtime: { state: "limited", reason: "profile_not_selected" } });
    });
    expect(none("runtime_profile_conformance")).toMatchObject({
      state: "unavailable",
      reasons: ["runtime_profile_not_requested"],
    });
    const unknown = assessments(({ record }) => {
      record.runtimeProfile = "unknown-profile";
    });
    expect(unknown("runtime_profile_conformance")).toMatchObject({
      state: "unavailable",
      reasons: ["unsupported_runtime_profile"],
    });
    const incomplete = assessments(({ execution }) =>
      Object.assign(execution.runtime, { mounts: { state: "assessed", codeOverlays: 0 } }),
    );
    expect(incomplete("runtime_profile_conformance")).toMatchObject({
      state: "unavailable",
      reasons: ["runtime_checks_incomplete"],
    });
    const contradictory = assessments(({ execution }) =>
      Object.assign(execution.runtime.mounts, { codeOverlays: 1 }),
    );
    expect(contradictory("runtime_profile_conformance")).toMatchObject({
      state: "invalid",
      reasons: ["runtime_code_overlay", "runtime_summary_inconsistent"],
    });
    const disguised = assessments(({ execution }) =>
      Object.assign(execution.runtime.mounts, { unknown: 1 }),
    );
    expect(disguised("runtime_profile_conformance")).toMatchObject({
      state: "invalid",
      reasons: ["runtime_summary_inconsistent", "unsupported_runtime_configuration"],
    });
  });

  it("rejects dispatch and adapter assertions even when local execution evidence is admissible", () => {
    const inputs = [
      file("build", build()),
      file("deployment", {
        ...deployment().record,
        dispatch: { adapterExecuted: true },
        verified: true,
      }),
    ];
    expect(() =>
      assess(deploymentSubject, "adapter_executed" as Predicate, inputs, policy(inputs)),
    ).toThrow("unsupported subject or predicate");
    expect(() =>
      assess(
        { kind: "dispatch" } as unknown as Subject,
        "execution_generation_consistency",
        inputs,
        policy(inputs),
      ),
    ).toThrow("unsupported subject or predicate");
    expect(JSON.stringify(verifyReleaseEvidence(inputs, policy(inputs)))).not.toMatch(
      /"dispatch"|"verified"|"attested"/,
    );
  });
});

function permutations<T>(values: T[]): T[][] {
  if (values.length === 0) return [[]];
  return values.flatMap((first, index) =>
    permutations(values.filter((_, n) => n !== index)).map((tail) => [first, ...tail]),
  );
}

describe("deterministic conflicts and separate observations", () => {
  it("is identical across every order and ignores exact duplicates without mutating its inputs", () => {
    const inputs = [
      file("build", build()),
      file("deployment", deployment().record),
      file("deployment", deployment({ sequence: 3, imageId: otherImage }).record),
      file("build", build(4, otherImage)),
    ];
    const trust = policy(inputs);
    const initialBytes = inputs.map(({ bytes }) => hash(bytes));
    const initialPolicy = JSON.stringify(trust);
    const expected = verifyReleaseEvidence(inputs, trust);
    for (const order of permutations(inputs)) {
      expect(verifyReleaseEvidence(order, trust)).toEqual(expected);
      expect(verifyReleaseEvidence([...order, order[0]!, order[1]!], trust)).toEqual(expected);
    }
    expect(initialBytes).toEqual(inputs.map(({ bytes }) => hash(bytes)));
    expect(initialPolicy).toBe(JSON.stringify(trust));
    expect(verifyReleaseEvidence(inputs, { ...trust, pins: [...trust.pins].reverse() })).toEqual(
      expected,
    );
  });

  it("scopes conflicts to the same generation and does not resolve them by observation UUID or time", () => {
    const a = file("deployment", deployment().record);
    const b = file("deployment", deployment({ sequence: 3, imageId: otherImage }).record);
    const unrelated = file("deployment", deployment({ sequence: 4, containerId: replica }).record);
    const inputs = [a, b, unrelated, file("build", build())];
    const trust = policy(inputs);
    for (const observationId of [id(2), id(3)]) {
      const result = selected(inputs, "execution_generation_consistency", {
        ...deploymentSubject,
        observationId,
      });
      expect(result).toMatchObject({
        state: "conflicting",
        reasons: ["execution_generation_conflict"],
        admittedEvidence: expect.arrayContaining([
          expect.objectContaining({ digest: hash(a.bytes) }),
          expect.objectContaining({ digest: hash(b.bytes) }),
        ]),
      });
      expect(result.admittedEvidence).toHaveLength(2);
    }
    expect(
      selected(
        inputs,
        "execution_generation_consistency",
        { ...deploymentSubject, observationId: id(4), containerId: replica },
        trust,
      ).state,
    ).toBe("corroborated");
    expect(selected(inputs, "deployment_artifact_observed", deploymentSubject, trust).state).toBe(
      "corroborated",
    );
    const revoked = {
      ...trust,
      revision: 2,
      revoked: { digests: [hash(b.bytes)], observations: [], executionObservationIds: [] },
    };
    expect(
      selected(inputs, "execution_generation_consistency", deploymentSubject, revoked).state,
    ).toBe("corroborated");
  });

  it("allows same-generation repeats, concurrent containers, restarts, replacements and rollback", () => {
    const second = build(8, otherImage);
    const first = deployment();
    const repeated = deployment({ sequence: 3 });
    const concurrent = deployment({ sequence: 4, containerId: replica });
    first.record.containers.push(concurrent.sample);
    concurrent.execution.evidenceReferences[0]!.observationId = id(2);
    const restart = deployment({ sequence: 5, startedAt: "2026-03-01T10:00:00.123456790Z" });
    const replacement = deployment({
      sequence: 6,
      containerId: "e".repeat(64),
      buildRecord: second,
      imageId: otherImage,
    });
    replacement.record.intent.artifact = artifact(otherImage);
    const rollback = deployment({ sequence: 7, containerId: "f".repeat(64) });
    expect(first.execution.generation.id).toBe(repeated.execution.generation.id);
    expect(first.execution.generation.id).not.toBe(restart.execution.generation.id);
    const inputs = [
      file("build", build()),
      file("build", second),
      ...[first, repeated, restart, replacement, rollback].map(({ record }) =>
        file("deployment", record),
      ),
    ];
    const report = verifyReleaseEvidence(inputs, policy(inputs));
    expect(report.assessments).toHaveLength(34);
    expect(report.assessments.every(({ state }) => state === "corroborated")).toBe(true);
  });

  it("finds contradictions in a reused build attempt or deployment observation identity", () => {
    const builds = [file("build", build()), file("build", build(1, otherImage))];
    expect(selected(builds, "build_record_integrity", buildSubject)).toMatchObject({
      state: "conflicting",
      reasons: ["build_attempt_conflict"],
    });
    const samples = [
      file("deployment", deployment().record),
      file("deployment", deployment({ imageId: otherImage }).record),
    ];
    expect(selected(samples, "deployment_artifact_observed")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_container_conflict"],
    });
  });

  it("keeps unavailable artifact fields separate from a competing admissible image claim", () => {
    const observed = deployment();
    const unavailable = deployment();
    Object.assign(unavailable.sample, {
      actualArtifact: null,
      execution: null,
      issues: ["container_image_unavailable"],
    });
    const inputs = [file("deployment", observed.record), file("deployment", unavailable.record)];
    expect(selected(inputs, "deployment_artifact_observed")).toMatchObject({
      state: "corroborated",
      reasons: ["deployment_artifact_observed", "execution_observed"],
    });
  });

  it("keeps an invalid embedded attempt visible alongside the deployment binding conflict", () => {
    const valid = deployment();
    const broken = deployment();
    broken.record.buildEvidence.reference.attemptId = id(100);
    const inputs = [
      file("build", build()),
      file("deployment", valid.record),
      file("deployment", broken.record),
    ];
    const report = verifyReleaseEvidence(inputs, policy(inputs));
    expect(selected(inputs, "build_execution_artifact_match")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_build_reference_conflict"],
    });
    expect(
      report.evidence.find(({ digest }) => digest === hash(inputs[2]!.bytes))?.issues,
    ).toContainEqual({
      containerId: container,
      state: "invalid",
      reason: "build_reference_mismatch",
    });
  });

  it.each([
    ["invalid", "invalid_build_reference", { state: "admitted", reference: { invalid: true } }],
    [
      "unavailable",
      "build_reference_unavailable",
      { state: "unavailable", reason: "build_evidence_unreadable" },
    ],
  ])(
    "blocks a build match when another pinned copy has an %s reference",
    (state, reason, buildEvidence) => {
      const changed = { ...deployment().record, buildEvidence };
      const inputs = [
        file("build", build()),
        file("deployment", deployment().record),
        file("deployment", changed),
      ];
      const trust = policy(inputs);
      const report = verifyReleaseEvidence(inputs, trust);
      expect(selected(inputs, "build_execution_artifact_match")).toMatchObject({
        state,
        reasons: [reason],
        admittedEvidence: expect.arrayContaining(
          inputs.slice(1).map(({ bytes }) => ({
            kind: "deployment",
            id: id(2),
            digest: hash(bytes),
          })),
        ),
      });
      expect(
        report.evidence.find(({ digest }) => digest === hash(inputs[2]!.bytes))?.issues,
      ).toContainEqual({ state, reason });
      expect(selected(inputs, "deployment_artifact_observed").state).toBe("corroborated");
      // An unpinned sibling is visible in the evidence audit without blocking admitted evidence.
      const onlyOriginal = verifyReleaseEvidence(inputs, policy(inputs.slice(0, 2)));
      expect(onlyOriginal.assessments.every(({ state }) => state === "corroborated")).toBe(true);
      expect(onlyOriginal.evidence).toContainEqual(
        expect.objectContaining({
          digest: hash(inputs[2]!.bytes),
          state: "declared",
        }),
      );
    },
  );

  it("allows same-image builds across separate observations and rejects two exact bindings in one UUID", () => {
    const a = build();
    const b = build(8);
    const first = file("deployment", deployment({ buildRecord: a }).record);
    const builds = [file("build", a), file("build", b)];
    const sameUuid = [...builds, first, file("deployment", deployment({ buildRecord: b }).record)];
    expect(selected(sameUuid, "build_execution_artifact_match")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_build_reference_conflict"],
    });
    const separate = [
      ...builds,
      first,
      file("deployment", deployment({ sequence: 3, buildRecord: b }).record),
    ];
    const trust = policy(separate);
    const report = verifyReleaseEvidence(separate, trust);
    expect(
      report.assessments.filter(({ predicate }) => predicate === "build_execution_artifact_match"),
    ).toHaveLength(2);
    expect(report.assessments.every(({ state }) => state === "corroborated")).toBe(true);
    expect(verifyReleaseEvidence([...separate, first, first], trust)).toEqual(report);
  });

  it("detects an incompatible reference in a partial same-UUID envelope with no container sample", () => {
    const changed = {
      ...deployment({ buildRecord: build(8) }).record,
      discovery: { state: "partial", issues: ["container_membership_changed"] },
      containers: [],
    };
    const inputs = [
      file("build", build()),
      file("deployment", deployment().record),
      file("deployment", changed),
    ];
    const report = verifyReleaseEvidence(inputs, policy(inputs));
    expect(selected(inputs, "build_execution_artifact_match")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_build_reference_conflict"],
    });
    expect(
      report.evidence.find(({ digest }) => digest === hash(inputs[2]!.bytes))?.conflicts,
    ).toMatchObject([{ reason: "deployment_build_reference_conflict" }]);
  });

  it("compares normalized build references and keeps distinct pins for equivalent envelopes", () => {
    const record = deployment().record;
    const pinned = file("deployment", record);
    const compact = { kind: "deployment" as const, bytes: Buffer.from(JSON.stringify(record)) };
    const inputs = [file("build", build()), pinned, compact];
    const trust = policy(inputs);
    const report = verifyReleaseEvidence(inputs, trust);
    expect(report.assessments.every(({ state }) => state === "corroborated")).toBe(true);
    expect(selected(inputs, "build_execution_artifact_match").admittedEvidence).toHaveLength(3);
    expect(report.evidence).toHaveLength(3);
    expect(verifyReleaseEvidence([...inputs, compact, pinned].reverse(), trust)).toEqual(report);
  });

  it("reports incompatible supported runtime values for the same retained inspect sample", () => {
    const a = deployment();
    const b = deployment();
    Object.assign(b.execution.runtime, { state: "limited", executionConfig: "unsupported" });
    const inputs = [file("deployment", a.record), file("deployment", b.record)];
    expect(selected(inputs, "runtime_profile_conformance")).toMatchObject({
      state: "conflicting",
      reasons: ["runtime_observation_conflict"],
    });
    expect(selected(inputs, "execution_generation_consistency").state).toBe("corroborated");
  });

  it("reports conflicting deployment intent when an admitted copy explicitly has no intent", () => {
    const absent = deployment();
    Object.assign(absent.record.intent, { artifact: null });
    const inputs = [file("deployment", deployment().record), file("deployment", absent.record)];
    const report = verifyReleaseEvidence(inputs, policy(inputs));
    expect(selected(inputs, "deployment_intent_match")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_intent_conflict"],
    });
    expect(
      report.evidence.filter(({ kind }) => kind === "deployment").map(({ conflicts }) => conflicts),
    ).toMatchObject([
      [{ reason: "deployment_intent_conflict" }],
      [{ reason: "deployment_intent_conflict" }],
    ]);
  });

  it("audits a malformed sibling and invalid bytes without suppressing a valid subject", () => {
    const fixture = deployment();
    fixture.record.containers.push({
      container: { kind: "docker_container_id", id: replica },
    } as typeof fixture.sample);
    const inputs = [file("deployment", fixture.record), file("build", build())];
    const invalid: EvidenceInput = { kind: "deployment", bytes: Buffer.from("broken") };
    const report = verifyReleaseEvidence([...inputs, invalid], policy(inputs));
    expect(report.assessments).toContainEqual(
      expect.objectContaining({
        subject: deploymentSubject,
        predicate: "deployment_artifact_observed",
        state: "corroborated",
      }),
    );
    expect(report.evidence).toContainEqual(
      expect.objectContaining({ digest: hash(invalid.bytes), state: "invalid" }),
    );
    expect(
      report.evidence.find(({ digest }) => digest === hash(inputs[0]!.bytes))?.issues,
    ).toContainEqual({
      containerId: replica,
      state: "invalid",
      reason: "invalid_container_record",
    });
  });
});

describe("offline CLI", () => {
  it("blocks a corroborated build link when a pinned copy references an unavailable digest", () => {
    const original = deployment();
    const changed = deployment();
    changed.record.buildEvidence.reference.evidence.digest = hash("unavailable build");
    const inputs = [
      file("build", build()),
      file("deployment", original.record),
      file("deployment", changed.record),
    ];
    const trust = policy(inputs);
    const report = verifyReleaseEvidence(inputs, trust);
    expect
      .soft(report.assessments.filter(({ state }) => state !== "corroborated"))
      .toMatchObject([{ predicate: "build_execution_artifact_match", state: "conflicting" }]);
    expect.soft(selected(inputs, "build_execution_artifact_match")).toMatchObject({
      state: "conflicting",
      reasons: ["deployment_build_reference_conflict"],
      conflicts: [
        {
          reason: "deployment_build_reference_conflict",
          evidence: expect.arrayContaining(
            inputs.slice(1).map(({ bytes }) => ({
              kind: "deployment",
              id: original.record.observationId,
              digest: hash(bytes),
            })),
          ),
        },
      ],
    });
    expect
      .soft(report.evidence.find(({ digest }) => digest === hash(inputs[2]!.bytes))?.issues)
      .toContainEqual({
        containerId: container,
        state: "unavailable",
        reason: "referenced_build_evidence_missing",
      });
    expect(
      report.evidence.filter(({ kind }) => kind === "deployment").map(({ conflicts }) => conflicts),
    ).toMatchObject([
      [{ reason: "deployment_build_reference_conflict" }],
      [{ reason: "deployment_build_reference_conflict" }],
    ]);
    for (const order of permutations(inputs)) {
      expect(verifyReleaseEvidence([...order, order[0]!], trust)).toEqual(report);
    }

    const directory = mkdtempSync(join(tmpdir(), "phase-2b-conflict-"));
    try {
      const policyPath = join(directory, "policy.json");
      writeFileSync(policyPath, JSON.stringify(trust));
      const evidenceFlags = inputs.flatMap(({ kind, bytes }, index) => {
        const path = join(directory, `evidence-${index}.json`);
        writeFileSync(path, bytes);
        return [`--${kind}-evidence`, path];
      });
      const cli = spawnSync(
        process.execPath,
        ["scripts/verify-release-evidence.ts", "--policy", policyPath, ...evidenceFlags, "--json"],
        { encoding: "utf8", windowsHide: true },
      );
      expect(cli.stderr).toBe("");
      expect.soft(cli.status).toBe(2);
      expect(JSON.parse(cli.stdout)).toMatchObject(report);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("accepts retained bytes published by the unmodified Phase 2A2 producer with fake Docker", () => {
    const directory = mkdtempSync(join(tmpdir(), "phase-2b-producer-"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-01T10:01:00Z"));
    try {
      const buildInput = file("build", build());
      const path = join(directory, "retained-build.json");
      writeFileSync(path, buildInput.bytes);
      const run = (args: string[]) => {
        if (args[0] === "context")
          return args[1] === "show" ? "local" : "unix:///var/run/docker.sock";
        if (args[2] === "info") return JSON.stringify([engine, "linux"]);
        if (args[3] === "ls") return container;
        if (args[3] === "inspect")
          return JSON.stringify({
            id: container,
            image,
            created: "2026-03-01T09:59:59Z",
            started: start,
            status: "running",
            running: true,
            project: "fixture-project",
            service: "app",
            runtime: { startup: true, standard: true, mounts: [], tmpfs: [null] },
          });
        throw new Error("unexpected fake Docker command");
      };
      const packet: { path: string; complete: boolean } = observeDeployment(
        {
          directory,
          project: "fixture-project",
          service: "app",
          intendedImageId: image,
          build: { path, digest: hash(buildInput.bytes) },
          profile,
        },
        run,
      );
      const deploymentInput = { kind: "deployment" as const, bytes: readFileSync(packet.path) };
      const inputs = [buildInput, deploymentInput];
      const report = verifyReleaseEvidence(inputs, policy(inputs));
      expect(packet.complete).toBe(true);
      expect(report.assessments).toHaveLength(7);
      expect(report.assessments.every(({ state }) => state === "corroborated")).toBe(true);
    } finally {
      vi.useRealTimers();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reports exact digests, exit codes and sanitized output from disposable files", () => {
    const directory = mkdtempSync(join(tmpdir(), "phase-2b-cli-"));
    try {
      const buildPath = join(directory, "private-build-path.json");
      const deploymentPath = join(directory, "private-deployment-path.json");
      const policyPath = join(directory, "private-policy-path.json");
      const inputs = [
        file("build", build()),
        file("deployment", {
          ...deployment().record,
          debugEnvironment: "private-sensitive-runtime-value",
        }),
      ];
      writeFileSync(buildPath, inputs[0]!.bytes);
      writeFileSync(deploymentPath, inputs[1]!.bytes);
      const trust = JSON.stringify(policy(inputs));
      writeFileSync(policyPath, trust);
      const run = (...args: string[]) =>
        spawnSync(process.execPath, ["scripts/verify-release-evidence.ts", ...args], {
          encoding: "utf8",
          timeout: 10_000,
          windowsHide: true,
        });
      const base = ["--policy", policyPath];
      const flags = [
        "--build-evidence",
        buildPath,
        "--build-digest",
        hash(inputs[0]!.bytes),
        "--deployment-evidence",
        deploymentPath,
      ];
      const ok = run(...base, ...flags, "--json");
      expect(ok.stderr).toBe("");
      expect(ok.status).toBe(0);
      expect(JSON.parse(ok.stdout)).toMatchObject({
        policyFileDigest: hash(trust),
        policy: { id: "fixture-policy" },
        evidence: inputs.map(({ bytes }) => ({ digest: hash(bytes), state: "admitted" })),
      });
      expect(ok.stdout).not.toMatch(/private-|sensitive-runtime-value/);
      const human = run(...base, ...flags);
      expect(human.status).toBe(0);
      expect(human.stdout).toContain("build_execution_artifact_match corroborated");
      const wrong = run(
        ...base,
        ...flags,
        "--deployment-digest",
        hash("wrong expectation"),
        "--json",
      );
      expect(wrong.status).toBe(2);
      expect(wrong.stdout).toContain("evidence_digest_mismatch");
      const missing = run(
        ...base,
        "--deployment-evidence",
        join(directory, "private-absent"),
        "--json",
      );
      expect(missing.status).toBe(2);
      expect(missing.stdout).toContain("deployment_evidence_missing");
      expect(missing.stdout).not.toContain("private-absent");
      const asPolicy = run(
        "--policy",
        deploymentPath,
        "--deployment-evidence",
        deploymentPath,
        "--json",
      );
      expect(asPolicy.status).toBe(1);
      expect(JSON.parse(asPolicy.stdout)).toMatchObject({
        policyProblem: "unsupported_policy_version",
      });
      expect(
        JSON.parse(asPolicy.stdout).assessments.every(
          ({ state }: { state: string }) => state !== "corroborated",
        ),
      ).toBe(true);
      expect(run("--help").status).toBe(0);
      expect(run("--build-digest", hash("unbound")).status).toBe(1);
      const badPolicy = run("--policy", join(directory, "private-missing-policy"));
      expect(badPolicy.status).toBe(1);
      expect(badPolicy.stderr).toBe("Unable to read the policy file.\n");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 20_000);
});
