#!/usr/bin/env node
import { basename, dirname, join, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { observeDeployment } from "./lib/docker-observation.mjs";
import { admitBuildEvidence } from "./lib/docker-observation-evidence.mjs";
import { buildWithEvidence, outputOutsideRepository } from "./lib/release-evidence.mjs";
import {
  auditManifest,
  readinessManifestVersion,
} from "../src/entities/provenance/readiness-contract.ts";
import { retainDispatchExcerpt } from "../src/entities/dispatch/capture-retention.ts";
import { captureTime } from "../src/entities/dispatch/capture-contract.ts";
import { checkDockerClient, dockerGuard } from "./phase-2e/docker.mjs";
import {
  connectIsolatedObserver,
  datasetProfile,
  observeRows,
  verifyObserver,
} from "./phase-2e/database.mjs";
import { jsonLimit, publishBytes, publishRecord, readPin } from "./phase-2e/evidence.mjs";
import {
  assertObserverUrl,
  boundedFile,
  checkAmbient,
  controlledRun,
  digest,
  fullId,
  identity,
  localPath,
  openEnrollment,
  scenario,
  separatePaths,
  sha,
  stopUnless,
  withMutationLock,
} from "./phase-2e/isolation.mjs";

const checkout = resolve(import.meta.dirname);
const root = dirname(checkout);
const usage =
  "Usage: node scripts/phase-2e.mjs COMMAND --option VALUE … (the protocol doc was removed on 2026-12-18; see git history)";
const online = [
  "preflight",
  "build",
  "create",
  "start",
  "restart",
  "stop",
  "observe",
  "logs",
  "fixture",
  "row",
  "lineage",
];
const base = ["proof", "proof-pin", "output", "ca", "observer-url"];
const app = ["container"];
const selection = ["policy", "policy-pin", "receipt-pin", "selector", "scenario"];
const commands = {
  preflight: [],
  build: ["commit", "slot"],
  create: ["build-pin", "slot"],
  start: app,
  restart: app,
  stop: app,
  observe: [...app, "build-pin", "expect"],
  logs: [...app, "since", "until"],
  fixture: [...app, "stage", "writer-password", "scenario"],
  row: [...app, ...selection, "expect"],
  lineage: [...app, ...selection, "row-pin", "expect"],
  pin: ["file", "digest", "output"],
  manifest: ["definition", "output"],
  verify: ["manifest-pin", "input", "output"],
};

export function parseArguments(args) {
  const [command, ...argv] = args;
  stopUnless(Object.hasOwn(commands, command), "unknown_command");
  const required = [...(online.includes(command) ? base : []), ...commands[command]];
  stopUnless(argv.length === required.length * 2, "wrong_argument_count");
  const options = Object.create(null);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].slice(2);
    const value = argv[i + 1];
    stopUnless(
      argv[i].startsWith("--") &&
        required.includes(key) &&
        !Object.hasOwn(options, key) &&
        value &&
        !value.startsWith("--") &&
        value.length < 4096,
      "invalid_arguments",
    );
    options[key] = value;
  }
  return { command, options };
}

const env = {
  PATH: "/usr/bin:/bin",
  LANG: "C",
  TZ: "UTC",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};
function localGit(args, options = {}) {
  const result = controlledRun("/usr/bin/git", args, {
    cwd: root,
    ...options,
    env: {
      ...env,
      GIT_ATTR_NOSYSTEM: "1",
      GIT_NO_REPLACE_OBJECTS: "1",
    },
  });
  stopUnless(result.status === 0, "git_command_failed");
  return result.stdout;
}

function readPrivate(path, limit) {
  const uid = process.getuid();
  localPath(dirname(path), "directory", uid);
  localPath(path, "file", uid);
  return boundedFile(path, limit, (stat) => stat.uid === uid && (stat.mode & 0o077) === 0);
}

function gitDirectory() {
  return localGit(["rev-parse", "--path-format=absolute", "--git-common-dir"]).toString().trim();
}

function externalDirectory(path, gitDir) {
  localPath(path, "directory", process.getuid());
  return outputOutsideRepository(path, root, gitDir);
}

function buildInput(directory, pin, proof, names) {
  const bytes = readPin(directory, pin);
  const filename = join(directory, pin.replace(":", "-") + ".json");
  const input = { path: filename, digest: pin };
  const entry = admitBuildEvidence(input);
  const data = JSON.parse(bytes.toString("utf8"));
  stopUnless(
    entry.state === "admitted" &&
      entry.reference.engine.id === proof.docker.engineId &&
      data.engine.context === names.context &&
      data.source.repository === "https://github.com/121nilsson/drone-intel-hub.git",
    "build_not_pinned_to_fixture_engine",
  );
  return {
    input,
    artifact: entry.reference.artifact.id,
    tag: data.tag,
    attempt: entry.reference.attemptId,
  };
}

function slot(value) {
  return z.enum(["app", "rollback"]).parse(value);
}

async function workerInput(options, common) {
  const stage = z.enum(["collect", "process", "move", "reanalyse", "retire"]).parse(options.stage);
  const rows = readScenario(common.read(options.scenario, 2048), common.proof);
  const password = common.read(options["writer-password"], 128).toString().trim();
  stopUnless(
    /^[a-f0-9]{64}$/.test(password) && password !== common.observerPassword,
    "invalid_writer_secret",
  );
  const { build } = await import("esbuild");
  const bundle = await build({
    stdin: {
      contents:
        "setTimeout(() => process.exit(1), 85000).unref();\n" +
        "require('./src/test/fixtures/phase-2e-worker.server.ts').runWorker(phase2eInput).then(" +
        "value => require('node:fs').writeSync(1, JSON.stringify(value)), () => { process.exitCode = 1; });",
      resolveDir: root,
      sourcefile: "phase2e-entry.cjs",
    },
    absWorkingDir: root,
    tsconfig: join(root, "tsconfig.json"),
    platform: "node",
    target: "node22",
    format: "cjs",
    bundle: true,
    write: false,
    logLevel: "silent",
  });
  const code = bundle.outputFiles[0].contents;
  const { proof, names, trust } = common;
  const request = JSON.stringify({
    stage,
    rows,
    password,
    trust,
    runId: proof.runId,
    datasetId: proof.datasetId,
    epochId: proof.epochId,
    clusterId: proof.database.clusterId,
    host: names.host,
    database: names.database,
  });
  return {
    bytes: Buffer.concat([Buffer.from("const phase2eInput = " + request + ";\n"), code]),
    codeDigest: sha(code),
    stage,
  };
}

function readScenario(bytes, proof) {
  stopUnless(sha(bytes) === proof.scenario, "scenario_pin_mismatch");
  return scenario.parse(JSON.parse(bytes.toString()));
}

async function runOnline(command, options, common) {
  const { docker, db, proof, names, directory } = common;
  const id = options.container === undefined ? undefined : fullId.parse(options.container);
  const appContainer = docker.inventory(id);
  await verifyObserver(db, datasetProfile(proof, names));

  if (command === "preflight")
    return {
      observer: "tls_and_read_only_role_verified",
      volume: "exclusive_owned",
      network: "internal_owned",
      networkId: proof.docker.networkId,
      databaseContainerId: proof.docker.databaseContainerId,
      databaseImage: proof.docker.databaseImage,
      postgresVersion: proof.database.version,
    };
  if (command === "build") {
    const name = slot(options.slot);
    const commit = z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .parse(options.commit);
    docker.verifyBase();
    let context;
    const { path, observation } = buildWithEvidence(
      {
        cwd: root,
        tag: names.project + ":" + name,
        directory,
        sourceCommit: commit,
        offline: true,
        retainContext: (bytes) => {
          stopUnless(bytes.length <= 64 * 2 ** 20, "build_context_limit");
          context = publishBytes(directory, bytes, "tar");
        },
      },
      (tool, args, settings) =>
        tool === "docker"
          ? docker.build(args, {
              input: settings.input,
              timeout: args.includes("--iidfile") ? 180_000 : 10_000,
            })
          : localGit(args, { limit: 64 * 2 ** 20, input: settings.input }),
    );
    docker.verifyBase();
    docker.inventory();
    return {
      build: sha(boundedFile(path, jsonLimit)),
      imageId: observation.artifact.id,
      iid: observation.result.id,
      context,
      commit,
    };
  }
  if (command === "create") {
    const name = slot(options.slot);
    const selected = buildInput(directory, options["build-pin"], proof, names);
    stopUnless(selected.tag === names.project + ":" + name, "build_slot_mismatch");
    return {
      containerId: docker.create(selected.artifact, name),
      imageId: selected.artifact,
      build: options["build-pin"],
      slot: name,
    };
  }
  if (["start", "restart", "stop"].includes(command)) {
    const imageId = docker.lifecycle(command, id);
    const state = docker.inventory(id).State;
    if (command === "restart")
      stopUnless(state.StartedAt !== appContainer.State.StartedAt, "restart_generation_unchanged");
    return {
      containerId: id,
      imageId,
      startedAt: state.StartedAt,
      previousStartedAt: appContainer.State.StartedAt,
    };
  }
  if (command === "observe") {
    const expected = z.enum(["match", "conflicting"]).parse(options.expect);
    const selected = buildInput(directory, options["build-pin"], proof, names);
    const { observation, path } = observeDeployment(
      {
        directory,
        project: names.project,
        service: appContainer.Config.Labels["com.docker.compose.service"],
        intendedImageId: selected.artifact,
        build: selected.input,
      },
      (args) => docker.observe(args, id),
    );
    stopUnless(
      observation.discovery.state === "complete" &&
        observation.containers.length === 1 &&
        observation.containers[0].execution,
      "incomplete_deployment_observation",
    );
    return {
      observation: sha(boundedFile(path, jsonLimit)),
      observationId: observation.observationId,
      image: observation.containers[0].comparison.state,
      build: observation.containers[0].buildRelationship.state,
      generation: observation.containers[0].execution.generation.id,
      expected,
      passed:
        observation.containers[0].comparison.state === expected &&
        observation.containers[0].buildRelationship.state === expected,
    };
  }
  if (command === "logs") {
    const since = captureTime.parse(options.since);
    const until = captureTime.parse(options.until);
    const bytes = docker.logs(id, since, until);
    const retained = retainDispatchExcerpt(
      bytes,
      {
        kind: "docker_timestamped_stdout",
        engineId: proof.docker.engineId,
        containerId: id,
      },
      new Date().toISOString(),
    );
    stopUnless(
      retained.receipts.length > 0 &&
        retained.receipts.length <= 3 &&
        retained.excerptStatus === "framed" &&
        retained.malformedCaptureLines === 0 &&
        bytes.toString("utf8").split("\n").length === retained.receipts.length + 1 &&
        retained.receipts.every(({ event }) => event.epochId === proof.epochId),
      "excerpt_outside_fixture",
    );
    return {
      since,
      until,
      coverage: "partial",
      excerpt: publishBytes(directory, bytes, "log"),
      receipts: retained.receipts.map((receipt) => ({
        captureId: receipt.event.captureId,
        rowReference: receipt.event.rowRef,
        artifact: publishRecord(directory, receipt),
      })),
    };
  }
  if (command === "fixture") {
    stopUnless(
      localGit(["status", "--porcelain", "--untracked-files=normal"]).length === 0,
      "fixture_requires_clean_checkout",
    );
    const { bytes, codeDigest, stage } = await workerInput(options, common);
    const sourceCommit = localGit(["rev-parse", "--verify", "HEAD^{commit}"]).toString().trim();
    const execution = docker.fixture(id, bytes);
    stopUnless(execution.stderr.length === 0, "unexpected_worker_stderr");
    const privateResult = JSON.parse(execution.stdout.toString());
    return {
      stage,
      sourceCommit,
      workerDigest: codeDigest,
      producerDeclaration: publishRecord(directory, privateResult),
      processingExecution: "unavailable",
    };
  }

  const policyBytes = common.read(options.policy, jsonLimit);
  stopUnless(
    digest.safeParse(options["policy-pin"]).success && sha(policyBytes) === options["policy-pin"],
    "capture_policy_pin_mismatch",
  );
  const rows = readScenario(common.read(options.scenario, 2048), proof);
  const selectorInput = JSON.parse(common.read(options.selector, 8192).toString());
  const expected = (command === "row" ? z.enum(["found", "absent"]) : z.enum(["observed"])).parse(
    options.expect,
  );
  const result = await observeRows({
    db,
    proof,
    names,
    appId: id,
    directory,
    policyBytes,
    receiptPin: options["receipt-pin"],
    rowPin: options["row-pin"],
    selectorInput,
    rows,
  });
  return { ...result, expected, passed: result.state === expected };
}

function runOffline(command, options, directory, gitDir) {
  if (command === "pin") {
    outputOutsideRepository(dirname(options.file), root, gitDir);
    const bytes = readPrivate(options.file, jsonLimit);
    stopUnless(
      digest.safeParse(options.digest).success && sha(bytes) === options.digest,
      "independent_artifact_pin_mismatch",
    );
    return publishBytes(directory, bytes, "json");
  }
  if (command === "manifest") {
    outputOutsideRepository(dirname(options.definition), root, gitDir);
    const input = JSON.parse(readPrivate(options.definition, jsonLimit).toString());
    const manifest = auditManifest.parse({ ...input, schemaVersion: readinessManifestVersion });
    return publishRecord(directory, manifest);
  }
  const input = externalDirectory(options.input, gitDir);
  separatePaths([directory, input]);
  const pin = digest.parse(options["manifest-pin"]);
  const result = controlledRun(
    process.execPath,
    [
      join(root, "scripts", "audit-readiness.ts"),
      "--input-dir",
      input,
      "--manifest-digest",
      pin,
      "--json",
    ],
    { env, cwd: root, timeout: 15_000, limit: 2 * 2 ** 20 },
  );
  stopUnless(
    [0, 2].includes(result.status) && result.stderr.length === 0,
    "offline_verifier_failed",
  );
  const output = JSON.parse(result.stdout.toString());
  const report = publishBytes(directory, result.stdout, "json");
  return {
    verifierExit: result.status,
    manifest: pin,
    report,
    readiness: output.readiness,
    coverage: output.coverage ?? null,
    processingExecution: "unavailable",
  };
}

async function main(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === "--help")) {
    process.stdout.write(usage + "\n");
    return;
  }
  const { command, options } = parseArguments(args);
  if (online.includes(command)) {
    let proof;
    try {
      proof = openEnrollment(options.proof, options["proof-pin"], process.env);
    } catch (error) {
      process.stderr.write(
        JSON.stringify({
          status: "NOT RUN",
          reason: "isolated environment not established",
          detail: publicReason(error),
        }) + "\n",
      );
      process.exitCode = 1;
      return;
    }
    const names = identity(proof.runId);
    process.env["PATH"] = env.PATH;
    const gitDir = gitDirectory();
    const directory = externalDirectory(options.output, gitDir);
    const engineData = "/var/lib/" + names.project;
    const proofDirectory = dirname(options.proof);
    separatePaths([directory, proofDirectory, root, names.root, engineData]);
    const read = (file, limit) => {
      separatePaths([dirname(file), directory, root, names.root, engineData]);
      outputOutsideRepository(dirname(file), root, gitDir);
      return readPrivate(file, limit);
    };
    const ca = read(options.ca, 16384);
    stopUnless(sha(ca) === proof.database.ca, "ca_pin_mismatch");
    const trust = { ca: ca.toString("utf8"), certificate: proof.database.certificate };
    const url = read(options["observer-url"], 512).toString().trim();
    const observerPassword = assertObserverUrl(url, proof, names);
    checkDockerClient(names, process.getuid());
    const docker = dockerGuard(proof, names);
    // The independently pinned enrollment and passive Docker inventory precede every SQL path.
    docker.inventory(options.container);
    const db = await connectIsolatedObserver(proof, names, url, trust);
    try {
      const execute = () =>
        runOnline(command, options, {
          db,
          docker,
          proof,
          names,
          directory,
          trust,
          observerPassword,
          read,
        });
      const result = ["build", "create", "start", "restart", "stop", "fixture"].includes(command)
        ? await withMutationLock(names, execute)
        : await execute();
      const stage = {
        schemaVersion: "phase-2e-real-integration-stage-1.0.0",
        command,
        status: result.passed === false ? "FAIL" : "PASS",
        proof: options["proof-pin"],
        run: proof.runId,
        at: new Date().toISOString(),
        engine: proof.docker.engineId,
        dataset: proof.datasetId,
        cluster: proof.database.clusterId,
        backupRestore: "not_run",
        cleanup: "owner_vm_deletion_pending",
        result,
      };
      process.stdout.write(
        JSON.stringify({ ...stage, artifact: publishRecord(directory, stage) }) + "\n",
      );
      if (stage.status === "FAIL") process.exitCode = 1;
    } finally {
      await db.end({ timeout: 1 });
    }
  } else {
    stopUnless(process.platform === "linux" && process.getuid() > 0, "requires_linux_operator");
    checkAmbient(process.env);
    const gitDir = gitDirectory();
    const result = runOffline(command, options, externalDirectory(options.output, gitDir), gitDir);
    process.stdout.write(JSON.stringify(result) + "\n");
    if (result.verifierExit === 2) process.exitCode = 2;
  }
}

function publicReason(error) {
  // Child stderr, connection strings, paths and validation payloads stay private.
  return /^[a-z][a-z_]{6,80}$/.test(error?.message)
    ? error.message
    : "validation_or_execution_failed";
}

if (
  process.argv[1] &&
  realpathSync.native(resolve(process.argv[1])) === fileURLToPath(import.meta.url)
) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(JSON.stringify({ status: "FAIL", reason: publicReason(error) }) + "\n");
    process.exitCode = 1;
  }
}
