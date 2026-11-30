import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { digestOf, outputOutsideRepository, publishEvidence } from "./release-evidence.mjs";
import {
  admitBuildEvidence,
  deploymentSchema,
  dockerTimestamp,
  imageIdentity,
  matches,
} from "./docker-observation-evidence.mjs";
import {
  assessRuntime,
  DockerObservationError,
  engineImageId,
  openDocker,
  runtimeProfile,
} from "./docker-observation-inspect.mjs";

const scriptCheckout = resolve(import.meta.dirname, "../..");
const statuses = new Set([
  "created",
  "running",
  "paused",
  "restarting",
  "removing",
  "exited",
  "dead",
]);

function evidenceDirectory(directory) {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete env[key];
  const gitDirectory = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: scriptCheckout, env, encoding: "utf8", stdio: "pipe", windowsHide: true },
  );
  return outputOutsideRepository(directory, scriptCheckout, gitDirectory.replace(/\r?\n$/, ""));
}

function compareArtifact(actual, intended) {
  if (!actual) return { state: "unavailable", reason: "actual_image_unavailable" };
  if (!intended) return { state: "not_observed", reason: "intended_image_not_supplied" };
  return actual.id === intended.id
    ? { state: "match" }
    : { state: "conflicting", reason: "different_image_id" };
}

function relateBuild(actual, engine, build) {
  if (build.state !== "admitted") return { state: "not_established", reason: build.reason };
  if (build.reference.engine.id !== engine.id) {
    return { state: "unavailable", reason: "different_engine_scope" };
  }
  if (!build.reference.artifact.platform.startsWith(`${engine.os}/`)) {
    return { state: "unavailable", reason: "unsupported_build_platform" };
  }
  return compareArtifact(actual, build.reference.artifact);
}

function readCandidate(docker, record, id, profile) {
  const { data, observedAt } = docker.inspect(id, profile);
  if (!data || data.id !== id) {
    throw new DockerObservationError("container_inspection_identity_mismatch");
  }
  if (data.project !== record.scope.project || data.service !== record.scope.service) {
    throw new DockerObservationError("compose_labels_missing_or_inconsistent");
  }

  const container = { kind: "docker_container_id", id };
  const artifact = matches(engineImageId, data.image) ? imageIdentity(data.image) : null;
  const createdAt = dockerTimestamp(data.created);
  const startedAt = dockerTimestamp(data.started);
  // Docker may report Running for a paused or restarting container. Neither state gives us
  // an actively running execution sample.
  const validStatus =
    statuses.has(data.status) &&
    typeof data.running === "boolean" &&
    (["paused", "restarting", "removing"].includes(data.status) ||
      data.running === (data.status === "running"));
  const status = validStatus ? data.status : null;
  const issues = [];
  if (data.created && !createdAt) issues.push("invalid_container_creation_timestamp");
  if (status === null) issues.push("container_state_unavailable");
  if (artifact === null) issues.push("container_image_unavailable");
  if (status === "running" && !startedAt) issues.push("container_start_unavailable");
  const source = { kind: "docker_container_inspect", container, observedAt };
  const execution =
    status === "running" && startedAt && artifact
      ? {
          schemaVersion: "execution-observation-1.0.0",
          observationId: randomUUID(),
          observedAt,
          engine: record.engine,
          scope: record.scope,
          container,
          createdAt,
          startedAt,
          generation: {
            kind: "docker_execution_generation_sha256_v1",
            id: digestOf(JSON.stringify([record.engine.id, id, startedAt])),
          },
          artifact,
          status: "running",
          runtime: assessRuntime(profile, data.runtime),
          evidenceReferences: [
            { kind: "deployment_observation", observationId: record.observationId },
            source,
          ],
        }
      : null;

  return {
    container,
    source,
    createdAt,
    status,
    actualArtifact: artifact,
    comparison: compareArtifact(artifact, record.intent.artifact),
    buildRelationship: relateBuild(artifact, record.engine, record.buildEvidence),
    execution,
    issues,
  };
}

function unavailableCandidate(id, reason) {
  return {
    container: { kind: "docker_container_id", id },
    source: null,
    createdAt: null,
    status: null,
    actualArtifact: null,
    comparison: { state: "unavailable", reason },
    buildRelationship: { state: "unavailable", reason },
    execution: null,
    issues: [reason],
  };
}

function observeContainers(record, run, profile) {
  let docker;
  let ids;
  try {
    docker = openDocker(run);
    record.engine = docker.engine;
    ids = docker.list(record.scope);
  } catch (error) {
    record.discovery = {
      state: "unavailable",
      reason: error instanceof DockerObservationError ? error.message : "docker_scope_unavailable",
    };
    return;
  }

  const issues = new Set();
  let scopeLost = false;
  for (const id of ids) {
    if (scopeLost) {
      record.containers.push(unavailableCandidate(id, "inspection_skipped_after_scope_loss"));
      continue;
    }
    try {
      record.containers.push(readCandidate(docker, record, id, profile));
    } catch (error) {
      if (!(error instanceof DockerObservationError)) throw error;
      record.containers.push(unavailableCandidate(id, error.message));
      scopeLost = error.scopeLost;
      issues.add(scopeLost ? error.message : "candidate_inspection_incomplete");
    }
  }

  // A second listing catches removals and replacements. Earlier bracketed inspections remain
  // useful point-in-time facts even when the scope no longer has the same membership.
  if (!scopeLost) {
    try {
      const finalIds = docker.list(record.scope);
      if (ids.length !== finalIds.length || ids.some((id, index) => id !== finalIds[index])) {
        issues.add("container_membership_changed");
      }
    } catch (error) {
      if (!(error instanceof DockerObservationError)) throw error;
      issues.add(error.scopeLost ? error.message : "final_discovery_unavailable");
    }
  }
  record.discovery = issues.size
    ? { state: "partial", issues: [...issues] }
    : { state: "complete", ...(ids.length === 0 && { reason: "no_matching_containers" }) };
}

/** Observe an entire Compose scope using passive Docker commands and publish a single envelope. */
export function observeDeployment(
  { directory, project, service, intendedImageId, build, profile },
  run,
  writeEvidence,
) {
  if (
    !matches(/^[a-z0-9][a-z0-9_-]{0,127}$/, project) ||
    !matches(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/, service) ||
    (intendedImageId !== undefined && !matches(engineImageId, intendedImageId)) ||
    (build !== undefined && (!build?.path || !matches(engineImageId, build.digest))) ||
    (profile !== undefined && profile !== runtimeProfile)
  ) {
    throw new Error("invalid observation options");
  }
  const output = evidenceDirectory(directory);
  const record = {
    schemaVersion: deploymentSchema,
    observationId: randomUUID(),
    observer: { name: "observe-deployment", version: "1.0.0" },
    authority: {
      kind: "operator_observation",
      engine: "trusted_local_docker",
      attestation: "none",
    },
    startedAt: new Date().toISOString(),
    engine: null,
    scope: { project, service },
    intent: {
      kind: "operator_declared",
      artifact: intendedImageId === undefined ? null : imageIdentity(intendedImageId),
    },
    runtimeProfile: profile ?? null,
    buildEvidence: admitBuildEvidence(build),
    discovery: null,
    containers: [],
  };
  observeContainers(record, run, profile);
  record.observedAt = new Date().toISOString();
  const path = publishEvidence(output, record.observationId, record, writeEvidence);
  const complete =
    record.discovery.state === "complete" &&
    record.containers.some((container) => container.execution) &&
    record.containers.every(
      (container) =>
        container.issues.length === 0 &&
        (!intendedImageId || container.comparison.state === "match") &&
        (!build || container.buildRelationship.state === "match"),
    );
  return { observation: record, path, complete };
}
