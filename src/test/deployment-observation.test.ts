import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test, vi } from "vitest";
// @ts-expect-error The operator CLI uses native Node ESM outside the application TS project.
import { observeDeployment } from "../../scripts/lib/docker-observation.mjs";
// @ts-expect-error The operator evidence reader uses native Node ESM.
import { readDeploymentObservation } from "../../scripts/lib/docker-observation-evidence.mjs";
// @ts-expect-error The shared publication helper uses native Node ESM.
import { publishEvidence } from "../../scripts/lib/release-evidence.mjs";

// Directory checks invoke Git even when every Docker command is faked.
vi.setConfig({ testTimeout: 30_000 });

const digest = (bytes: string | Buffer) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const image = `sha256:${"a".repeat(64)}`;
const otherImage = `sha256:${"b".repeat(64)}`;
const container = "c".repeat(64);
const replica = "d".repeat(64);
const third = "e".repeat(64);
const engine = "fixture-engine-identity";
const started = "2026-11-30T12:00:00.123456781Z";
const serviceScope = { project: "fixture-project", service: "app" };
const local = "unix:///var/run/docker.sock";

const fixture = test.extend<{ directory: string }>({
  directory: async ({ task: _task }, provide) => {
    const directory = mkdtempSync(join(tmpdir(), "deployment-evidence-test-"));
    try {
      await provide(directory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
});

function buildObservation(id = image, engineId = engine) {
  const commit = "1".repeat(40);
  const tree = "2".repeat(40);
  const buildId = digest(`${commit}:${tree}`).slice(7, 39);
  return {
    schemaVersion: "build-observation-1.0.0",
    authority: "operator_observation",
    state: "observed",
    attemptId: randomUUID(),
    observedAt: "2026-11-30T11:00:00.000Z",
    source: { repository: "https://example.test/owner/fixture", commit, tree },
    context: {
      kind: "git_archive_tar_stdin",
      digest: digest("archive"),
      byteLength: 1024,
      dockerignoreDigest: null,
    },
    tools: {
      git: "git version 2.54.0.windows.1",
      dockerClient: "29.0.2",
      dockerServer: "29.0.2",
      buildx: "v0.38.1",
    },
    engine: { id: engineId, context: "build-context-alias" },
    tag: "fixture:mutable",
    buildId,
    result: { kind: "docker_build_iid", id },
    artifact: { kind: "docker_engine_image_id", id, platform: "linux/amd64" },
    labels: { state: "consistent", revision: commit, buildId },
    registryManifest: { state: "unavailable", reason: "not_observed" },
  };
}

function retainedBuild(directory: string, record: object = buildObservation()) {
  const bytes = JSON.stringify(record);
  const path = join(directory, `retained-${randomUUID()}.json`);
  writeFileSync(path, bytes);
  return { path, digest: digest(bytes) };
}

function running(id = container, changes: Record<string, unknown> = {}) {
  return {
    id,
    image,
    created: "2026-11-30T11:59:59Z",
    status: "running",
    running: true,
    started,
    ...serviceScope,
    runtime: { startup: true, standard: true, mounts: [], tmpfs: [null] },
    ...changes,
  };
}

function fakeDocker(inspections: Record<string, object> = { [container]: running() }) {
  const calls: string[][] = [];
  const state = {
    engine,
    context: "local",
    endpoint: local,
    os: "linux",
    lists: [Object.keys(inspections).join("\n")],
    failList: false,
    onInspect: (_id: string) => {},
  };
  let listIndex = 0;
  const run = (args: string[]) => {
    calls.push(args);
    if (args[0] === "context") return args[1] === "show" ? state.context : state.endpoint;
    expect(args.slice(0, 2)).toEqual(["--host", local]);
    if (args[2] === "info") return JSON.stringify([state.engine, state.os]);
    if (args[2] === "container" && args[3] === "ls") {
      expect(args.slice(4)).toEqual([
        "--all",
        "--no-trunc",
        "--quiet",
        "--filter",
        `label=com.docker.compose.project=${serviceScope.project}`,
        "--filter",
        `label=com.docker.compose.service=${serviceScope.service}`,
      ]);
      if (state.failList) throw new Error("private diagnostic");
      return state.lists[Math.min(listIndex++, state.lists.length - 1)]!;
    }
    if (args[2] === "container" && args[3] === "inspect") {
      const id = args.at(-1)!;
      expect(id).toMatch(/^[a-f0-9]{64}$/);
      state.onInspect(id);
      return JSON.stringify(inspections[id]);
    }
    throw new Error("unapproved Docker operation");
  };
  return { calls, run, state };
}

const options = (directory: string) => ({ directory, ...serviceScope, intendedImageId: image });

fixture(
  "links a scoped running image to independently retained build bytes and explicit intent",
  ({ directory }) => {
    const build = retainedBuild(directory);
    const fake = fakeDocker();
    const { observation, path, complete } = observeDeployment(
      { ...options(directory), build },
      fake.run,
    );
    const [sample] = observation.containers;
    expect(complete).toBe(true);
    expect(observation).toMatchObject({
      schemaVersion: "deployment-observation-1.0.0",
      engine: { id: engine, context: "local", kind: "docker_engine" },
      scope: serviceScope,
      discovery: { state: "complete" },
      buildEvidence: { state: "admitted", reference: { evidence: { digest: build.digest } } },
    });
    expect(sample).toMatchObject({
      comparison: { state: "match" },
      buildRelationship: { state: "match" },
      execution: {
        schemaVersion: "execution-observation-1.0.0",
        container: { kind: "docker_container_id", id: container },
        artifact: { kind: "docker_engine_image_id", id: image },
        createdAt: "2026-11-30T11:59:59.000000000Z",
        startedAt: started,
        generation: {
          kind: "docker_execution_generation_sha256_v1",
          id: digest(JSON.stringify([engine, container, started])),
        },
        scope: serviceScope,
        status: "running",
        runtime: { state: "limited", reason: "profile_not_selected" },
      },
    });
    expect(sample.execution.evidenceReferences[0].observationId).toBe(observation.observationId);
    const expected = digest(readFileSync(path));
    expect(basename(path)).toBe(`${expected.replace(":", "-")}.json`);
    expect(readDeploymentObservation(path, expected)).toEqual(observation);
    expect(JSON.stringify(observation)).not.toMatch(/"verified"|"dispatch"|"registryManifest"/i);
    appendFileSync(path, " ");
    expect(() => readDeploymentObservation(path, expected)).toThrow("digest mismatch");
    expect(() => readDeploymentObservation(join(directory, "absent.json"), expected)).toThrow(
      /ENOENT/,
    );
  },
);

fixture(
  "records all concurrent instances and distinguishes repeated samples, restart and replacement",
  ({ directory }) => {
    const samples = { [container]: running(), [replica]: running(replica) };
    const observe = () => observeDeployment(options(directory), fakeDocker(samples).run);
    const first = observe();
    const same = observe();
    const generations = (record: typeof first) =>
      record.observation.containers.map(
        (item: { execution: { generation: { id: string } } }) => item.execution.generation.id,
      );
    expect(generations(first)).toHaveLength(2);
    expect(new Set(generations(first)).size).toBe(2);
    expect(generations(same)).toEqual(generations(first));
    expect(same.path).not.toBe(first.path);
    expect(same.observation.observationId).not.toBe(first.observation.observationId);
    expect(same.observation.containers[0].execution.observationId).not.toBe(
      first.observation.containers[0].execution.observationId,
    );

    samples[container] = running(container, { started: "2026-11-30T12:00:00.123456782Z" });
    const restarted = observe();
    expect(generations(restarted)[0]).not.toBe(generations(first)[0]);
    expect(generations(restarted)[1]).toBe(generations(first)[1]);
    const replaced = observeDeployment(
      options(directory),
      fakeDocker({ [third]: running(third) }).run,
    );
    expect(generations(first)).not.toContain(generations(replaced)[0]);
    expect(readdirSync(directory)).toHaveLength(4);
  },
);

fixture(
  "records a known image conflict despite matching tag and claimed labels, then observes rollback",
  ({ directory }) => {
    const build = retainedBuild(directory);
    const fake = fakeDocker({
      [container]: running(container, {
        image: otherImage,
        tag: "fixture:mutable",
        claimedBuildId: buildObservation().buildId,
      }),
    });
    const different = observeDeployment({ ...options(directory), build }, fake.run);
    expect(different.complete).toBe(false);
    expect(different.observation.containers[0]).toMatchObject({
      comparison: { state: "conflicting", reason: "different_image_id" },
      buildRelationship: { state: "conflicting" },
      execution: { artifact: { id: otherImage } },
    });
    expect(
      fake.calls.some((args) => args.includes("fixture:mutable") || args.includes("image")),
    ).toBe(false);
    const restored = observeDeployment(
      { ...options(directory), build },
      fakeDocker({ [replica]: running(replica) }).run,
    );
    expect(restored.observation.containers[0]).toMatchObject({
      buildRelationship: { state: "match" },
      execution: { container: { id: replica }, artifact: { id: image } },
    });
  },
);

fixture(
  "leaves intent and build relationship unestablished when the operator supplies neither",
  ({ directory }) => {
    const docker = fakeDocker({
      [container]: running(container, { labels: buildObservation().labels }),
    });
    const { observation } = observeDeployment({ directory, ...serviceScope }, docker.run);
    expect(observation.intent.artifact).toBeNull();
    expect(observation.containers[0]).toMatchObject({
      comparison: { state: "not_observed" },
      buildRelationship: { state: "not_established", reason: "build_evidence_not_supplied" },
      execution: { status: "running" },
    });
  },
);

fixture(
  "admits a build record with no containers and records stopped containers without an execution",
  ({ directory }) => {
    const build = retainedBuild(directory);
    const none = observeDeployment({ ...options(directory), build }, fakeDocker({}).run);
    expect(none.complete).toBe(false);
    expect(none.observation.discovery).toEqual({
      state: "complete",
      reason: "no_matching_containers",
    });
    expect(none.observation.buildEvidence.state).toBe("admitted");
    expect(none.observation.containers).toEqual([]);
    for (const [status, flag] of [
      ["exited", false],
      ["paused", true],
      ["restarting", true],
    ]) {
      const stopped = fakeDocker({ [container]: running(container, { status, running: flag }) });
      const result = observeDeployment({ ...options(directory), build }, stopped.run);
      expect(result.complete).toBe(false);
      expect(result.observation.containers[0]).toMatchObject({
        status,
        comparison: { state: "match" },
        execution: null,
      });
    }
  },
);

fixture(
  "retains independent execution facts when retained build evidence is absent, malformed or conflicting",
  ({ directory }) => {
    const good = retainedBuild(directory);
    const builds = [
      [
        { ...good, digest: digest("incorrect bytes") },
        "conflicting",
        "build_evidence_digest_mismatch",
      ],
      [{ ...good, path: join(directory, "missing") }, "not_observed", "build_evidence_missing"],
      [
        retainedBuild(directory, { schemaVersion: "build-observation-1.0.0" }),
        "malformed",
        "invalid_build_evidence",
      ],
      [
        retainedBuild(directory, {
          ...buildObservation(),
          result: { kind: "docker_build_iid", id: otherImage },
        }),
        "malformed",
        "invalid_build_evidence",
      ],
    ] as const;
    for (const [build, state, reason] of builds) {
      const result = observeDeployment({ ...options(directory), build }, fakeDocker().run);
      expect(result.complete).toBe(false);
      expect(result.observation.buildEvidence).toMatchObject({ state, reason });
      expect(result.observation.containers[0]).toMatchObject({
        comparison: { state: "match" },
        buildRelationship: { state: "not_established", reason },
        execution: { status: "running" },
      });
    }
    const wrongEngine = retainedBuild(directory, buildObservation(image, "other-fixture-engine"));
    const result = observeDeployment(
      { ...options(directory), build: wrongEngine },
      fakeDocker().run,
    );
    expect(result.complete).toBe(false);
    expect(result.observation.containers[0].buildRelationship).toEqual({
      state: "unavailable",
      reason: "different_engine_scope",
    });
  },
);

fixture(
  "keeps unavailable artifact and start fields distinct from a known mismatch",
  ({ directory }) => {
    for (const changes of [{ image: null }, { image: "fixture:mutable" }, { image: [image] }]) {
      const fake = fakeDocker({ [container]: running(container, changes) });
      const result = observeDeployment(options(directory), fake.run);
      expect(result.observation.containers[0]).toMatchObject({
        status: "running",
        actualArtifact: null,
        comparison: { state: "unavailable" },
        execution: null,
      });
    }
    for (const changes of [
      { started: "0001-01-01T00:00:00Z" },
      { started: "2026-02-31T12:00:00Z" },
      { running: false },
    ]) {
      const fake = fakeDocker({ [container]: running(container, changes) });
      const result = observeDeployment(options(directory), fake.run);
      expect(result.observation.containers[0]).toMatchObject({
        actualArtifact: { id: image },
        comparison: { state: "match" },
        execution: null,
      });
      expect(result.complete).toBe(false);
    }
  },
);

fixture(
  "rejects malformed or out-of-scope inspect data without dropping a valid sibling",
  ({ directory }) => {
    for (const [data, reason] of [
      [running(replica), "container_inspection_identity_mismatch"],
      [running(container, { project: undefined }), "compose_labels_missing_or_inconsistent"],
      [running(container, { service: ["app"] }), "compose_labels_missing_or_inconsistent"],
      [
        { id: container, project: "elsewhere", service: "app" },
        "compose_labels_missing_or_inconsistent",
      ],
      [undefined, "malformed_container_inspection"],
    ] as const) {
      const fake = fakeDocker({ [container]: data ?? {}, [replica]: running(replica) });
      const run = (args: string[]) => {
        const value = fake.run(args);
        return data === undefined && args[3] === "inspect" && args.at(-1) === container
          ? "{"
          : value;
      };
      const result = observeDeployment(options(directory), run);
      expect(result.observation.discovery.state).toBe("partial");
      expect(result.observation.containers[0]).toMatchObject({
        actualArtifact: null,
        execution: null,
        issues: [reason],
      });
      expect(result.observation.containers[1].execution.container.id).toBe(replica);
    }
  },
);

fixture(
  "rejects engine, endpoint or context drift while retaining earlier bracketed facts",
  ({ directory }) => {
    for (const changes of [
      { engine: "replacement-engine" },
      { context: "replacement-context" },
      { endpoint: "unix:///another.sock" },
    ]) {
      const fake = fakeDocker({
        [container]: running(),
        [replica]: running(replica),
        [third]: running(third),
      });
      fake.state.onInspect = (id) => {
        if (id === replica) Object.assign(fake.state, changes);
      };
      const result = observeDeployment(options(directory), fake.run);
      expect(result.complete).toBe(false);
      expect(result.observation.discovery).toEqual({
        state: "partial",
        issues: ["docker_scope_changed"],
      });
      expect(result.observation.containers[0].execution.container.id).toBe(container);
      expect(result.observation.containers[1]).toMatchObject({
        execution: null,
        issues: ["docker_scope_changed"],
      });
      expect(result.observation.containers[2]).toMatchObject({
        execution: null,
        issues: ["inspection_skipped_after_scope_loss"],
      });
    }
  },
);

fixture(
  "reports unavailable discovery for unsupported Docker or malformed listings",
  ({ directory }) => {
    for (const [changes, reason] of [
      [{ engine: "unknown" }, "engine_identity_unavailable"],
      [{ endpoint: "tcp://localhost:2375" }, "unsupported_docker_endpoint"],
      [{ os: "windows" }, "unsupported_engine_os"],
      [{ lists: ["abbreviated-id"] }, "malformed_container_listing"],
      [{ lists: [`${container}\n${container}`] }, "malformed_container_listing"],
      [
        {
          lists: [
            Array.from({ length: 65 }, (_, index) => index.toString(16).padStart(64, "0")).join(
              "\n",
            ),
          ],
        },
        "candidate_limit_exceeded",
      ],
      [{ failList: true }, "container_discovery_failed"],
    ] as const) {
      const fake = fakeDocker();
      Object.assign(fake.state, changes);
      const result = observeDeployment(options(directory), fake.run);
      expect(result.complete).toBe(false);
      expect(result.observation.discovery).toEqual({ state: "unavailable", reason });
      expect(result.observation.containers).toEqual([]);
    }
  },
);

fixture(
  "keeps replacement races and Docker errors explicit without leaking diagnostics",
  ({ directory }) => {
    const fake = fakeDocker({ [container]: running(), [replica]: running(replica) });
    fake.state.lists = [`${container}\n${replica}`, `${replica}\n${third}`];
    fake.state.onInspect = (id) => {
      if (id === container) throw new Error("secret-stderr-marker");
    };
    const result = observeDeployment(options(directory), fake.run);
    expect(result.complete).toBe(false);
    expect(result.observation.discovery).toEqual({
      state: "partial",
      issues: ["candidate_inspection_incomplete", "container_membership_changed"],
    });
    expect(result.observation.containers[0]).toMatchObject({
      execution: null,
      issues: ["container_inspection_failed"],
    });
    expect(result.observation.containers[1].execution.container.id).toBe(replica);
    expect(readFileSync(result.path, "utf8")).not.toContain("secret-stderr-marker");
  },
);

fixture(
  "publishes only runtime classifications and flags overlay and unsupported configuration",
  ({ directory }) => {
    const docker = fakeDocker({
      [container]: running(container, {
        runtime: {
          startup: false,
          standard: false,
          mounts: [
            ["bind", "/app"],
            ["volume", "/app/data"],
            ["volume", "/app/data/asdf-secret-marker"],
          ],
          tmpfs: ["/app/migrations", null],
          source: "/private/host-secret-marker",
        },
        env: ["SECRET=env-secret-marker"],
        args: ["--password=arg-secret-marker"],
      }),
      [replica]: running(replica, { runtime: null }),
    });
    const result = observeDeployment(
      { ...options(directory), profile: "drone-intel-hub" },
      docker.run,
    );
    expect(result.observation.containers[0].execution.runtime).toMatchObject({
      state: "limited",
      findings: true,
      startup: "differs_from_profile",
      executionConfig: "unsupported",
      mounts: { codeOverlays: 2, configurationOrData: 2 },
    });
    expect(result.observation.containers[1].execution.runtime).toMatchObject({
      state: "limited",
      startup: "unavailable",
      mounts: { state: "unavailable" },
    });
    const format = docker.calls.find((args) => args[3] === "inspect")![5]!;
    expect(format).not.toMatch(/\.Env|\.Source|\.Config\.Labels\}\}|json \.HostConfig\}\}/);
    expect(readFileSync(result.path, "utf8")).not.toMatch(/secret-marker|\/app\//);
  },
);

fixture(
  "keeps a fresh identity sample when the client cannot project runtime fields",
  ({ directory }) => {
    const docker = fakeDocker({ [container]: running(container, { runtime: undefined }) });
    const result = observeDeployment(
      { ...options(directory), profile: "drone-intel-hub" },
      (args: string[]) => {
        if (args[3] === "inspect" && args[5]?.includes('"runtime":')) {
          throw new Error("unsupported runtime format");
        }
        return docker.run(args);
      },
    );
    expect(result.complete).toBe(true);
    expect(result.observation.containers[0].execution).toMatchObject({
      status: "running",
      artifact: { id: image },
      runtime: { state: "limited", startup: "unavailable", mounts: { state: "unavailable" } },
    });
  },
);

fixture(
  "rejects unsafe output locations and never replaces an existing content address",
  ({ directory }) => {
    const fake = fakeDocker();
    const alias = join(directory, "checkout-alias");
    symlinkSync(process.cwd(), alias, "junction");
    for (const bad of [
      ".",
      process.cwd(),
      join(process.cwd(), ".git"),
      join(directory, "missing"),
      alias,
    ]) {
      expect(() => observeDeployment(options(bad), fake.run)).toThrow();
    }
    expect(fake.calls).toEqual([]);
    const observationId = randomUUID();
    const sample = { observationId };
    const bytes = `${JSON.stringify(sample, null, 2)}\n`;
    const path = join(directory, `${digest(bytes).replace(":", "-")}.json`);
    writeFileSync(path, "prior bytes");
    expect(() => publishEvidence(directory, observationId, sample)).toThrow(/EEXIST/);
    expect(readFileSync(path, "utf8")).toBe("prior bytes");
    expect(readdirSync(directory).sort()).toEqual([basename(alias), basename(path)].sort());
  },
);

fixture(
  "leaves no published record after a partial write and preserves interleaved publications",
  ({ directory }) => {
    for (const interrupt of [true, false]) {
      expect(() =>
        observeDeployment(options(directory), fakeDocker().run, (fd: number) => {
          writeSync(fd, "partial");
          if (interrupt) throw new Error("simulated interruption");
        }),
      ).toThrow(/interruption|incomplete evidence write/);
      expect(readdirSync(directory)).toEqual([]);
    }
    let otherPath: string | undefined;
    const outer = observeDeployment(
      options(directory),
      fakeDocker().run,
      (fd: number, bytes: Buffer) => {
        expect(readdirSync(directory)).toEqual([expect.stringMatching(/^\..+\.tmp$/)]);
        otherPath = observeDeployment(options(directory), fakeDocker().run).path;
        writeFileSync(fd, bytes);
      },
    );
    expect(otherPath).toBeDefined();
    expect(otherPath).not.toBe(outer.path);
    expect(readdirSync(directory).sort()).toEqual(
      [basename(outer.path), basename(otherPath!)].sort(),
    );
  },
);

test("the CLI documents its flags and rejects a build file supplied without a trusted digest", () => {
  const cli = "scripts/observe-deployment.mjs";
  expect(execFileSync(process.execPath, [cli, "--help"], { encoding: "utf8" })).toContain(
    "--build-digest",
  );
  expect(() =>
    execFileSync(
      process.execPath,
      [
        cli,
        "--project",
        "test",
        "--service",
        "app",
        "--evidence-dir",
        tmpdir(),
        "--build-evidence",
        "untrusted.json",
      ],
      { stdio: "pipe" },
    ),
  ).toThrow();
});
