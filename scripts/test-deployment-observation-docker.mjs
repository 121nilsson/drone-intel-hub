#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readDeploymentObservation } from "./lib/docker-observation-evidence.mjs";
import { fullContainerId, openDocker } from "./lib/docker-observation-inspect.mjs";
import { buildWithEvidence, digestOf } from "./lib/release-evidence.mjs";

// Linux x86-64 ELF containing a pause syscall loop. The scratch fixture needs no compiler,
// downloads, shell, writable mount, or network, and it runs no application code.
function idleExecutable() {
  const instructions = Buffer.from([0xb8, 0x22, 0, 0, 0, 0x0f, 0x05, 0xeb, 0xf7]);
  const bytes = Buffer.alloc(120 + instructions.length);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(bytes);
  bytes.writeUInt16LE(2, 16); // executable
  bytes.writeUInt16LE(62, 18); // x86-64
  bytes.writeUInt32LE(1, 20); // ELF version
  bytes.writeBigUInt64LE(0x400078n, 24); // entry point
  bytes.writeBigUInt64LE(64n, 32); // program header offset
  bytes.writeUInt16LE(64, 52); // ELF header size
  bytes.writeUInt16LE(56, 54); // program header size
  bytes.writeUInt16LE(1, 56); // one program header
  bytes.writeUInt32LE(1, 64); // loadable segment
  bytes.writeUInt32LE(5, 68); // readable and executable
  bytes.writeBigUInt64LE(0x400000n, 80); // virtual address
  bytes.writeBigUInt64LE(0x400000n, 88); // physical address
  bytes.writeBigUInt64LE(BigInt(bytes.length), 96); // file size
  bytes.writeBigUInt64LE(BigInt(bytes.length), 104); // memory size
  bytes.writeBigUInt64LE(4096n, 112); // page alignment
  instructions.copy(bytes, 120);
  return bytes;
}

const engine = openDocker().engine;
const host = execFileSync(
  "docker",
  ["context", "inspect", engine.context, "--format", "{{.Endpoints.docker.Host}}"],
  { encoding: "utf8", stdio: "pipe" },
).trim();
assert.match(host, /^(?:unix:\/\/\/[^\r\n]+|npipe:\/\/\/\/\.\/pipe\/[a-zA-Z0-9_.-]+)$/);
const env = { ...process.env };
for (const key of [
  "DOCKER_CONTEXT",
  "DOCKER_HOST",
  "DOCKER_TLS",
  "DOCKER_TLS_VERIFY",
  "DOCKER_CERT_PATH",
]) {
  delete env[key];
}
const docker = (...args) =>
  execFileSync("docker", ["--host", host, ...args], {
    encoding: "utf8",
    env,
    stdio: "pipe",
    timeout: 30_000,
  }).trim();
function checkEngine() {
  assert.equal(docker("info", "--format", "{{.ID}}"), engine.id, "Docker engine changed");
  assert.deepEqual(openDocker().engine, engine, "Docker context changed");
}
checkEngine();
assert.ok(
  ["x86_64", "amd64"].includes(docker("info", "--format", "{{.Architecture}}")),
  "Disposable test requires a local Linux x86-64 daemon",
);

const project = `phase2a2-${randomUUID()}`;
const ownershipLabel = "io.drone-intel-hub.phase2a2.test";
const tags = [];
const temp = mkdtempSync(join(tmpdir(), "phase2a2-docker-test-"));
const source = join(temp, "source");
const directory = join(temp, "evidence");
const cli = fileURLToPath(new URL("./observe-deployment.mjs", import.meta.url));
const git = (...args) =>
  execFileSync("git", args, { cwd: source, encoding: "utf8", stdio: "pipe" }).trim();
const ownedId = '{{.Id}} {{index .Config.Labels "' + ownershipLabel + '"}}';

function commitFixture(message) {
  git("add", "--all");
  git("update-index", "--chmod=+x", "idle");
  git(
    "-c",
    "user.name=Docker fixture",
    "-c",
    "user.email=fixture@example.test",
    "-c",
    "commit.gpgsign=false",
    "-c",
    `core.hooksPath=${join(temp, "hooks")}`,
    "commit",
    "--quiet",
    "-m",
    message,
  );
}

function buildFixture(revision) {
  writeFileSync(join(source, "revision"), revision);
  commitFixture(`Disposable fixture ${revision}`);
  const tag = `${project}:${revision}`;
  tags.push(tag);
  checkEngine();
  const { observation, path } = buildWithEvidence({ cwd: source, directory, tag });
  assert.equal(observation.engine.id, engine.id);
  return { id: observation.artifact.id, path, digest: digestOf(readFileSync(path)) };
}

function assertOwnedContainer(id) {
  assert.match(id, fullContainerId);
  assert.equal(docker("container", "inspect", "--format", ownedId, id), `${id} ${project}`);
}

function mutateContainer(id, ...args) {
  checkEngine();
  assertOwnedContainer(id);
  docker("container", ...args, id);
}

function startFixture(name, artifact, ...args) {
  checkEngine();
  const id = docker(
    "container",
    "create",
    "--pull",
    "never",
    "--network",
    "none",
    "--name",
    `${project}-${name}`,
    "--label",
    `${ownershipLabel}=${project}`,
    "--label",
    `com.docker.compose.project=${project}`,
    "--label",
    "com.docker.compose.service=app",
    "--env",
    "TEST_SECRET=runtime-env-marker",
    ...args,
    artifact.id,
  );
  mutateContainer(id, "start");
  return id;
}

function sample(artifact) {
  checkEngine();
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "--project",
      project,
      "--service",
      "app",
      "--evidence-dir",
      directory,
      "--intended-image-id",
      artifact.id,
      "--build-evidence",
      artifact.path,
      "--build-digest",
      artifact.digest,
      "--runtime-profile",
      "drone-intel-hub",
    ],
    { encoding: "utf8", stdio: "pipe", timeout: 90_000 },
  );
  if (result.error) throw result.error;
  const output = result.stdout;
  const path = /^evidence=(.+)$/m.exec(output)?.[1];
  const digest = /^evidence_digest=(sha256:[a-f0-9]{64})$/m.exec(output)?.[1];
  assert.ok(path && digest);
  assert.doesNotMatch(readFileSync(path, "utf8"), /runtime-env-marker|host-secret-marker/);
  const record = readDeploymentObservation(path, digest);
  assert.equal(
    result.status,
    0,
    JSON.stringify({
      discovery: record.discovery,
      buildEvidence: record.buildEvidence.state,
      candidateIssues: record.containers.map((candidate) => candidate.issues),
    }),
  );
  assert.equal(record.discovery.state, "complete");
  assert.equal(record.buildEvidence.reference.evidence.digest, artifact.digest);
  assert.deepEqual(record.scope, { project, service: "app" });
  for (const candidate of record.containers) {
    assert.equal(candidate.actualArtifact.id, artifact.id);
    assert.equal(candidate.comparison.state, "match");
    assert.equal(candidate.buildRelationship.state, "match");
    assert.equal(candidate.execution.status, "running");
  }
  return record.containers;
}

const failures = [];
try {
  mkdirSync(source);
  mkdirSync(directory);
  mkdirSync(join(temp, "hooks"));
  git("init", "--quiet");
  git("remote", "add", "origin", "https://example.test/phase2a2/disposable");
  writeFileSync(join(source, "idle"), idleExecutable());
  writeFileSync(
    join(source, "Dockerfile"),
    [
      "FROM scratch",
      "ARG D5_BUILD_GIT_SHA",
      "ARG D5_BUILD_ID",
      `LABEL ${ownershipLabel}=${project}`,
      'LABEL org.opencontainers.image.revision="$D5_BUILD_GIT_SHA" org.opencontainers.image.version="$D5_BUILD_ID"',
      "ENV PATH=/usr/local/bin",
      "WORKDIR /app",
      "COPY idle /usr/local/bin/docker-entrypoint.sh",
      "COPY revision /app/revision",
      'ENTRYPOINT ["docker-entrypoint.sh"]',
      'CMD ["node", ".output/server/index.mjs"]',
      "",
    ].join("\n"),
  );

  const old = buildFixture("old");
  const newer = buildFixture("new");
  assert.notEqual(newer.id, old.id);
  const first = startFixture("first", old, "--tmpfs", "/app/data:rw,noexec");
  const firstSamples = sample(old);
  assert.equal(firstSamples.length, 1);
  const initial = firstSamples[0].execution;
  assert.equal(initial.container.id, first);
  assert.equal(initial.runtime.startup, "matches_profile");
  assert.equal(initial.runtime.mounts.configurationOrData, 1);
  assert.equal(initial.runtime.mounts.codeOverlays, 0);

  mutateContainer(first, "restart", "--time", "0");
  const restarted = sample(old)[0].execution;
  assert.equal(restarted.container.id, initial.container.id);
  assert.notEqual(restarted.startedAt, initial.startedAt);
  assert.notEqual(restarted.generation.id, initial.generation.id);

  const second = startFixture("second", old, "--tmpfs", "/app/.output:rw,noexec");
  const replicas = sample(old).map((candidate) => candidate.execution);
  assert.deepEqual(
    new Set(replicas.map((sample) => sample.container.id)),
    new Set([first, second]),
  );
  assert.equal(new Set(replicas.map((sample) => sample.generation.id)).size, 2);
  const overlay = replicas.find((sample) => sample.container.id === second).runtime;
  assert.equal(overlay.findings, true);
  assert.equal(overlay.mounts.codeOverlays, 1);
  mutateContainer(first, "rm", "--force");
  mutateContainer(second, "rm", "--force");

  const replacement = startFixture(
    "replacement",
    newer,
    "--entrypoint",
    "docker-entrypoint.sh",
    "--init",
  );
  const [updated] = sample(newer);
  assert.equal(updated.container.id, replacement);
  assert.notEqual(updated.execution.generation.id, restarted.generation.id);
  assert.equal(updated.execution.runtime.executionConfig, "unsupported");
  mutateContainer(replacement, "rm", "--force");

  const rolledBack = startFixture("rollback", old);
  const [rollback] = sample(old);
  assert.equal(rollback.container.id, rolledBack);
  assert.equal(rollback.actualArtifact.id, old.id);
  assert.equal(
    new Set(
      [
        initial,
        restarted,
        ...replicas.filter((sample) => sample.container.id === second),
        updated.execution,
        rollback.execution,
      ].map((sample) => sample.generation.id),
    ).size,
    5,
  );
  console.log(
    "Docker integration passed with two Phase 2A1 scratch builds, restart, replicas, replacement, and rollback.",
  );
} catch (error) {
  failures.push(error);
} finally {
  try {
    checkEngine();
    const ids = docker(
      "container",
      "ls",
      "--all",
      "--quiet",
      "--no-trunc",
      "--filter",
      `label=${ownershipLabel}=${project}`,
    )
      .split(/\r?\n/)
      .filter(Boolean);
    for (const id of ids) mutateContainer(id, "rm", "--force");
    for (const tag of tags) {
      checkEngine();
      const tagged = docker("image", "ls", "--quiet", "--no-trunc", "--filter", `reference=${tag}`);
      if (!tagged) continue;
      assert.match(tagged, /^sha256:[a-f0-9]{64}$/);
      assert.equal(docker("image", "inspect", "--format", ownedId, tag), `${tagged} ${project}`);
      docker("image", "rm", "--no-prune", tag);
    }
    assert.equal(
      docker(
        "container",
        "ls",
        "--all",
        "--quiet",
        "--filter",
        `label=${ownershipLabel}=${project}`,
      ),
      "",
    );
    assert.equal(
      docker("image", "ls", "--quiet", "--filter", `label=${ownershipLabel}=${project}`),
      "",
    );
    console.log("Disposable test containers and image tags cleaned up.");
  } catch (error) {
    failures.push(new Error(`Cleanup failed for disposable scope ${project}`, { cause: error }));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
if (failures.length) throw new AggregateError(failures, "Docker integration failed");
