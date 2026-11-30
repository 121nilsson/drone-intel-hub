import { digestOf, readBuildObservation, readEvidenceJson } from "./release-evidence.mjs";
import { contextName, engineId, engineImageId } from "./docker-observation-inspect.mjs";

const gitId = /^[a-f0-9]{40}$/;
const declaredBuildId = /^[a-f0-9]{32}$/;
const version = /^v?\d+\.\d+\.\d+[a-zA-Z0-9.+-]*$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const deploymentSchema = "deployment-observation-1.0.0";
export const imageIdentity = (id) => ({ kind: "docker_engine_image_id", id });
export const matches = (pattern, value) => typeof value === "string" && pattern.test(value);

// Keep Docker's fractional precision so starts in the same millisecond remain distinct.
export function dockerTimestamp(value) {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  if (!parts || parts[1] === "0001-01-01T00:00:00") return null;
  const date = new Date(`${parts[1]}Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== parts[1]) return null;
  return `${parts[1]}.${(parts[2] ?? "").padEnd(9, "0")}Z`;
}

function isRepositoryUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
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
}

function validBuild(record) {
  const { artifact, attemptId, buildId, context, engine, labels, result, source, tag, tools } =
    record;
  return (
    record.authority === "operator_observation" &&
    record.state === "observed" &&
    matches(uuid, attemptId) &&
    dockerTimestamp(record.observedAt) !== null &&
    isRepositoryUrl(source?.repository) &&
    matches(gitId, source?.commit) &&
    matches(gitId, source?.tree) &&
    context?.kind === "git_archive_tar_stdin" &&
    matches(engineImageId, context.digest) &&
    Number.isSafeInteger(context.byteLength) &&
    context.byteLength > 0 &&
    (context.dockerignoreDigest === null || matches(engineImageId, context.dockerignoreDigest)) &&
    matches(/^git version [a-zA-Z0-9.+-]+$/, tools?.git) &&
    [tools?.dockerClient, tools?.dockerServer, tools?.buildx].every((value) =>
      matches(version, value),
    ) &&
    matches(engineId, engine?.id) &&
    matches(contextName, engine?.context) &&
    matches(declaredBuildId, buildId) &&
    buildId === digestOf(`${source.commit}:${source.tree}`).slice(7, 39) &&
    matches(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,511}$/, tag) &&
    artifact?.kind === "docker_engine_image_id" &&
    matches(engineImageId, artifact.id) &&
    matches(/^[a-z0-9_]{1,32}\/[a-z0-9_]{1,32}$/, artifact.platform) &&
    result?.kind === "docker_build_iid" &&
    result.id === artifact.id &&
    labels?.state === "consistent" &&
    labels.revision === source.commit &&
    labels.buildId === buildId &&
    record.registryManifest?.state === "unavailable" &&
    record.registryManifest.reason === "not_observed"
  );
}

export function admitBuildEvidence(input) {
  if (!input) return { state: "not_observed", reason: "build_evidence_not_supplied" };
  const { path, digest } = input;
  const expectedEvidence = {
    kind: "sha256_evidence_digest",
    digest,
    authority: "operator_supplied",
  };
  let record;
  try {
    record = readBuildObservation(path, digest);
  } catch (error) {
    if (error.code === "ENOENT") {
      return { state: "not_observed", reason: "build_evidence_missing", expectedEvidence };
    }
    if (error.code === "EVIDENCE_DIGEST_MISMATCH") {
      return { state: "conflicting", reason: "build_evidence_digest_mismatch", expectedEvidence };
    }
    if (error.code) {
      return { state: "unavailable", reason: "build_evidence_unreadable", expectedEvidence };
    }
    return { state: "malformed", reason: "invalid_build_evidence", expectedEvidence };
  }
  if (!validBuild(record)) {
    return { state: "malformed", reason: "invalid_build_evidence", expectedEvidence };
  }
  return {
    state: "admitted",
    reference: {
      kind: "build_observation",
      schemaVersion: record.schemaVersion,
      attemptId: record.attemptId,
      evidence: expectedEvidence,
      engine: { kind: "docker_engine", id: record.engine.id, context: record.engine.context },
      artifact: { ...imageIdentity(record.artifact.id), platform: record.artifact.platform },
    },
  };
}

/** Read the published envelope against a separately retained digest. */
export function readDeploymentObservation(path, expectedDigest) {
  const record = readEvidenceJson(path, expectedDigest);
  if (
    record.schemaVersion !== deploymentSchema ||
    !matches(uuid, record.observationId) ||
    !Array.isArray(record.containers)
  ) {
    throw new Error("invalid deployment observation envelope");
  }
  return record;
}
