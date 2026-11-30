import { z } from "zod";
import {
  artifactIdentity,
  buildArtifact,
  buildId,
  buildSchema,
  containerIdentity,
  contextName,
  deploymentSchema,
  digest,
  engineId,
  executionSchema,
  format,
  gitId,
  operatorAuthority,
  repository,
  runtimeProfile,
  sha256,
  uuid,
  type Problem,
} from "./contract.ts";

type Checked<T> = { value: T; problem?: never } | { value?: never; problem: Problem };
export const invalid = (reason: string): Problem => ({ state: "invalid", reason });
export const unavailable = (reason: string): Problem => ({ state: "unavailable", reason });
const failed = (problem: Problem) => ({ problem });

export function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Docker uses a zero timestamp sentinel and can report starts a nanosecond apart.
const timestamp = z.string().transform((value, ctx) => {
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  const stem = parts?.[1];
  if (stem && parts[0] === value && stem > "0001-01-01T00:00:00") {
    const date = new Date(`${stem}Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === stem)
      return `${stem}.${(parts[2] ?? "").padEnd(9, "0")}Z`;
  }
  ctx.addIssue({ code: "custom" });
  return z.NEVER;
});
const canonicalTimestamp = z.string().superRefine((value, ctx) => {
  const parsed = timestamp.safeParse(value);
  if (!parsed.success || parsed.data !== value) ctx.addIssue({ code: "custom" });
});
const localEngine = z.object({ id: engineId, context: contextName });
const deploymentEngine = localEngine.extend({
  kind: z.literal("docker_engine"),
  context: contextName.refine((value) => value.length <= 128),
  transport: z.enum(["unix_socket", "named_pipe"]),
  os: z.literal("linux"),
});
const scope = z.object({
  project: format(/^[a-z0-9][a-z0-9_-]{0,127}$/),
  service: format(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/),
});
const version = format(/^v?\d+\.\d+\.\d+[a-zA-Z0-9.+-]*$/);
const buildRecord = z.object({
  attemptId: uuid,
  authority: z.literal(operatorAuthority),
  state: z.literal("observed"),
  observedAt: timestamp,
  source: z.object({ repository, commit: gitId, tree: gitId }),
  context: z.object({
    kind: z.literal("git_archive_tar_stdin"),
    digest,
    byteLength: z.number().safe().int().positive(),
    dockerignoreDigest: digest.nullable(),
  }),
  tools: z.object({
    git: format(/^git version [a-zA-Z0-9.+-]+$/),
    dockerClient: version,
    dockerServer: version,
    buildx: version,
  }),
  engine: localEngine,
  buildId,
  tag: format(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/),
  result: z.object({ kind: z.literal("docker_build_iid"), id: digest }),
  artifact: buildArtifact,
  labels: z.object({ state: z.literal("consistent"), revision: gitId, buildId }),
  registryManifest: z.object({
    state: z.literal("unavailable"),
    reason: z.literal("not_observed"),
  }),
});
export type Build = z.output<typeof buildRecord>;

export function readBuild(record: Record<string, unknown>): Checked<Build> {
  const artifact = fields(record["artifact"]);
  if (
    typeof artifact["kind"] === "string" &&
    artifact["kind"] !== artifactIdentity.shape.kind.value
  )
    return failed(unavailable("unsupported_artifact_kind"));
  const parsed = buildRecord.safeParse(record);
  if (!parsed.success) return failed(invalid("invalid_build_record"));
  const value = parsed.data;
  const { commit, tree } = value.source;
  if (value.buildId !== sha256(`${commit}:${tree}`).slice(7, 39))
    return failed(invalid("build_id_mismatch"));
  if (value.result.id !== value.artifact.id) return failed(invalid("build_iid_mismatch"));
  if (value.labels.revision !== commit || value.labels.buildId !== value.buildId)
    return failed(invalid("build_labels_inconsistent"));
  return { value };
}

const inspectSource = z.object({
  kind: z.literal("docker_container_inspect"),
  container: containerIdentity,
  observedAt: timestamp,
});
const statuses = z.enum([
  "created",
  "running",
  "paused",
  "restarting",
  "removing",
  "exited",
  "dead",
]);
const candidateRecord = z.object({
  container: containerIdentity,
  source: inspectSource.nullable(),
  createdAt: canonicalTimestamp.nullable(),
  status: statuses.nullable(),
  actualArtifact: artifactIdentity.nullable(),
  issues: z.array(z.string()),
  execution: z.unknown(),
});
const runtimeCounts = z.number().int().nonnegative().safe();
const runtimeChecks = z
  .object({
    profile: z.literal(runtimeProfile),
    state: z.enum(["assessed", "limited"]),
    findings: z.boolean(),
    startup: z.enum(["matches_profile", "differs_from_profile", "unavailable"]),
    executionConfig: z.enum(["standard", "unsupported", "unavailable"]),
    mounts: z.discriminatedUnion("state", [
      z.object({ state: z.literal("unavailable") }).strict(),
      z
        .object({
          state: z.literal("assessed"),
          codeOverlays: runtimeCounts,
          configurationOrData: runtimeCounts,
          other: runtimeCounts,
          unknown: runtimeCounts,
        })
        .strict(),
    ]),
  })
  .strict();
const noProfile = z
  .object({
    state: z.literal("limited"),
    reason: z.literal("profile_not_selected"),
  })
  .strict();

export function checkRuntime(profile: string | null, raw: unknown) {
  if (profile === null) {
    return noProfile.safeParse(raw).success
      ? { reasons: ["runtime_profile_not_requested"], state: "unavailable" as const }
      : { reasons: ["runtime_profile_inconsistent"], state: "invalid" as const };
  }
  if (profile !== runtimeProfile)
    return { reasons: ["unsupported_runtime_profile"], state: "unavailable" as const };
  const checked = runtimeChecks.safeParse(raw);
  if (!checked.success)
    return { reasons: ["runtime_checks_incomplete"], state: "unavailable" as const };
  const { state, findings, startup, executionConfig, mounts } = checked.data;
  const overlay = mounts.state === "assessed" && mounts.codeOverlays > 0;
  const unknownMount = mounts.state === "assessed" && (mounts.unknown > 0 || mounts.other > 0);
  const deviates = startup === "differs_from_profile" || overlay;
  const unsupported = executionConfig === "unsupported" || unknownMount;
  const limited =
    startup === "unavailable" ||
    executionConfig !== "standard" ||
    mounts.state === "unavailable" ||
    unknownMount;
  const reasons = [
    ...(startup === "differs_from_profile" ? ["runtime_startup_mismatch"] : []),
    ...(overlay ? ["runtime_code_overlay"] : []),
    ...(unsupported ? ["unsupported_runtime_configuration"] : []),
    ...(startup === "unavailable" ||
    executionConfig === "unavailable" ||
    mounts.state === "unavailable"
      ? ["runtime_checks_unavailable"]
      : []),
  ];
  if (findings !== deviates || state !== (limited ? "limited" : "assessed"))
    return { reasons: ["runtime_summary_inconsistent", ...reasons], state: "invalid" as const };
  const checks = { startup, executionConfig, mounts };
  if (deviates) return { reasons, checks, state: "conflicting" as const };
  if (limited) return { reasons, checks, state: "unavailable" as const };
  return { reasons: ["runtime_profile_checks_match"], checks, state: "corroborated" as const };
}

const buildReference = z.object({
  kind: z.literal("build_observation"),
  schemaVersion: z.literal(buildSchema),
  attemptId: uuid,
  evidence: z.object({
    kind: z.literal("sha256_evidence_digest"),
    digest,
    authority: z.literal("operator_supplied"),
  }),
  engine: localEngine.extend({ kind: z.literal("docker_engine") }),
  artifact: buildArtifact,
});
const headerRecord = z.object({
  observationId: uuid,
  observer: z.object({ name: z.literal("observe-deployment"), version: z.literal("1.0.0") }),
  authority: z.object({
    kind: z.literal(operatorAuthority),
    engine: z.literal("trusted_local_docker"),
    attestation: z.literal("none"),
  }),
  startedAt: timestamp,
  observedAt: timestamp,
  engine: deploymentEngine.nullable(),
  scope,
  intent: z.object({ kind: z.literal("operator_declared"), artifact: z.unknown() }),
  runtimeProfile: z.string().nullable(),
  discovery: z.discriminatedUnion("state", [
    z
      .object({
        state: z.literal("complete"),
        reason: z.literal("no_matching_containers").optional(),
      })
      .strict(),
    z.object({ state: z.literal("partial"), issues: z.array(z.string()).nonempty() }).strict(),
    z.object({ state: z.literal("unavailable"), reason: z.string().min(1) }).strict(),
  ]),
  containers: z.array(z.unknown()).max(64),
});
const executionRecord = z.object({
  observationId: uuid,
  observedAt: timestamp,
  engine: deploymentEngine,
  scope,
  container: containerIdentity,
  createdAt: canonicalTimestamp.nullable(),
  startedAt: canonicalTimestamp,
  generation: z.object({ kind: z.literal("docker_execution_generation_sha256_v1"), id: digest }),
  artifact: artifactIdentity,
  status: z.literal("running"),
  runtime: z.unknown(),
  evidenceReferences: z.tuple([
    z.object({ kind: z.literal("deployment_observation"), observationId: uuid }),
    inspectSource,
  ]),
});
type Header = z.output<typeof headerRecord>;
type CandidateRecord = z.output<typeof candidateRecord>;
type Execution = z.output<typeof executionRecord>;
type BuildReference = z.output<typeof buildReference>;
type Intent = z.output<typeof artifactIdentity> | null;
export type Candidate = {
  id: string;
  details: Checked<CandidateRecord>;
  execution: Checked<Execution>;
};
export type Deployment = Omit<Header, "containers" | "intent"> & {
  intent: Checked<Intent>;
  buildReference: Checked<BuildReference>;
  containers: Candidate[];
  issues: Problem[];
  complete: boolean;
};

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const inspectionIssues = [
  "invalid_container_creation_timestamp",
  "container_state_unavailable",
  "container_image_unavailable",
  "container_start_unavailable",
];

function readExecution(header: Header, sample: CandidateRecord): Checked<Execution> {
  const { execution } = sample;
  if (execution === null) {
    if (sample.status === null) return failed(unavailable("container_status_unavailable"));
    if (sample.status !== "running") return failed(unavailable("container_not_running"));
    return failed(
      unavailable(
        sample.actualArtifact ? "execution_start_unavailable" : "actual_image_unavailable",
      ),
    );
  }
  const record = fields(execution);
  if (typeof record["schemaVersion"] === "string" && record["schemaVersion"] !== executionSchema)
    return failed(unavailable("unsupported_execution_schema"));
  if (record["schemaVersion"] !== executionSchema)
    return failed(invalid("invalid_execution_schema"));
  if (!canonicalTimestamp.safeParse(record["startedAt"]).success)
    return failed(invalid("execution_start_invalid"));
  const parsed = executionRecord.safeParse(execution);
  if (!parsed.success) return failed(invalid("invalid_execution_record"));
  const value = parsed.data;
  if (
    sample.status !== "running" ||
    sample.source === null ||
    sample.issues.includes("container_start_unavailable") ||
    value.observedAt !== sample.source.observedAt ||
    value.createdAt !== sample.createdAt ||
    value.startedAt > value.observedAt ||
    (value.createdAt !== null && value.startedAt < value.createdAt)
  )
    return failed(invalid("execution_sample_inconsistent"));
  if (!same(value.engine, header.engine)) return failed(invalid("execution_engine_mismatch"));
  if (!same(value.scope, header.scope)) return failed(invalid("execution_scope_mismatch"));
  if (!same(value.container, sample.container))
    return failed(invalid("execution_container_mismatch"));
  if (!same(value.artifact, sample.actualArtifact))
    return failed(invalid("execution_artifact_mismatch"));
  if (
    value.evidenceReferences[0].observationId !== header.observationId ||
    !same(value.evidenceReferences[1], sample.source)
  )
    return failed(invalid("execution_reference_mismatch"));
  if (
    value.generation.id !==
    sha256(JSON.stringify([value.engine.id, value.container.id, value.startedAt]))
  )
    return failed(invalid("execution_generation_mismatch"));
  return { value };
}

function readCandidate(header: Header, id: string, raw: unknown): Candidate {
  const invalidCandidate = (problem: Problem): Candidate => ({
    id,
    details: failed(problem),
    execution: failed(problem),
  });
  const artifact = fields(fields(raw)["actualArtifact"]);
  if (
    typeof artifact["kind"] === "string" &&
    artifact["kind"] !== artifactIdentity.shape.kind.value
  )
    return invalidCandidate(unavailable("unsupported_artifact_kind"));
  const parsed = candidateRecord.safeParse(raw);
  if (!parsed.success) return invalidCandidate(invalid("invalid_container_record"));
  const value = parsed.data;
  const { source, status, createdAt, actualArtifact, issues } = value;
  if (source === null) {
    const absent =
      status === null &&
      actualArtifact === null &&
      createdAt === null &&
      value.execution === null &&
      issues.length > 0;
    return invalidCandidate(
      absent
        ? unavailable("container_inspection_unavailable")
        : invalid("container_inspect_reference_missing"),
    );
  }
  if (
    source.container.id !== id ||
    source.observedAt < header.startedAt ||
    source.observedAt > header.observedAt ||
    (createdAt !== null && createdAt > source.observedAt)
  )
    return invalidCandidate(invalid("container_inspect_reference_mismatch"));
  if (
    issues.some((issue) => !inspectionIssues.includes(issue)) ||
    new Set(issues).size !== issues.length ||
    issues.includes("container_state_unavailable") !== (status === null) ||
    issues.includes("container_image_unavailable") !== (actualArtifact === null) ||
    (issues.includes("invalid_container_creation_timestamp") && createdAt !== null) ||
    (issues.includes("container_start_unavailable") && status !== "running")
  )
    return invalidCandidate(invalid("container_inspection_issues_inconsistent"));
  return { id, details: { value }, execution: readExecution(header, value) };
}

function readBuildReference(raw: unknown): Checked<BuildReference> {
  const record = fields(raw);
  if (record["state"] === "admitted") {
    const parsed = buildReference.safeParse(record["reference"]);
    return parsed.success ? { value: parsed.data } : failed(invalid("invalid_build_reference"));
  }
  if (
    ["not_observed", "conflicting", "unavailable", "malformed"].some(
      (state) => record["state"] === state,
    ) &&
    record["reference"] === undefined &&
    typeof record["reason"] === "string" &&
    (record["expectedEvidence"] === undefined ||
      z
        .object({
          kind: z.literal("sha256_evidence_digest"),
          digest,
          authority: z.literal("operator_supplied"),
        })
        .safeParse(record["expectedEvidence"]).success)
  )
    return failed(unavailable("build_reference_unavailable"));
  return failed(invalid("invalid_build_reference"));
}

export function readDeployment(record: Record<string, unknown>): Checked<Deployment> {
  const observer = fields(record["observer"]);
  if (
    typeof observer["name"] === "string" &&
    typeof observer["version"] === "string" &&
    (observer["name"] !== "observe-deployment" || observer["version"] !== "1.0.0")
  )
    return failed(unavailable("unsupported_deployment_observer"));
  const parsed = headerRecord.safeParse(record);
  if (!parsed.success) return failed(invalid("invalid_deployment_envelope"));
  const { containers, intent, ...header } = parsed.data;
  const { discovery, engine, startedAt, observedAt } = header;
  if (
    startedAt > observedAt ||
    (engine === null && discovery.state !== "unavailable") ||
    (discovery.state === "unavailable" && containers.length !== 0)
  )
    return failed(invalid("deployment_scope_inconsistent"));
  const candidates = new Map<string, Candidate>();
  const issues: Problem[] = [];
  for (const raw of containers) {
    const parsedId = containerIdentity.safeParse(fields(raw)["container"]);
    if (!parsedId.success) {
      issues.push(invalid("invalid_container_identity"));
      continue;
    }
    const { id } = parsedId.data;
    candidates.set(
      id,
      candidates.has(id)
        ? {
            id,
            details: failed(invalid("duplicate_container_identity")),
            execution: failed(invalid("duplicate_container_identity")),
          }
        : readCandidate(parsed.data, id, raw),
    );
  }
  const samples = [...candidates.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const complete =
    discovery.state === "complete" &&
    issues.length === 0 &&
    samples.every(({ details }) => details.value !== undefined) &&
    (containers.length === 0) === (discovery.reason === "no_matching_containers");
  if (discovery.state === "complete" && !complete)
    issues.push(invalid("discovery_summary_inconsistent"));
  const intended = artifactIdentity.nullable().safeParse(intent.artifact);
  return {
    value: {
      ...header,
      intent: intended.success
        ? { value: intended.data }
        : failed(invalid("invalid_intended_artifact")),
      buildReference: readBuildReference(record["buildEvidence"]),
      containers: samples,
      issues,
      complete,
    },
  };
}

export function observationSchema(kind: "build" | "deployment") {
  return kind === "build" ? buildSchema : deploymentSchema;
}
