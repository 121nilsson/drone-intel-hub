import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { pinnedPostgresTls } from "../../src/shared/infra/postgres/dispatch-capture-observer.server.ts";
import { parseArguments } from "../phase-2e.mjs";
import { assertContainer, assertNetwork, assertVolume, dockerGuard, startup } from "./docker.mjs";
import { publishBytes, readPin } from "./evidence.mjs";
import {
  assertObserverUrl,
  checkAmbient,
  identity,
  ownerLabel,
  pinnedEndpoint,
  projectLabel,
  scenario,
  separatePaths,
  serviceLabel,
  sha,
  verifyEnrollment,
} from "./isolation.mjs";

const id = (n) => "10000000-0000-4000-8000-" + n.toString().padStart(12, "0");
const hash = (c) => "sha256:" + c.repeat(64);
const now = Date.parse("2030-01-01T10:00:00.000Z");
const host = { platform: "linux", uid: 1001, machineId: "a".repeat(32), productUuid: id(2) };
const proof = {
  schemaVersion: "phase-2e-isolation-1.0.0",
  purpose: "new_disposable_vm_engine_and_database",
  runId: id(1),
  datasetId: id(3),
  epochId: id(4),
  scenario: hash("4"),
  isolation: {
    vmDedicated: true,
    engineNew: true,
    datasetEmptyAtProvisioning: true,
    externalNetworkBlocked: true,
  },
  vm: { machineId: host.machineId, productUuid: host.productUuid },
  issuedAt: "2030-01-01T09:00:00.000Z",
  expiresAt: "2030-01-01T12:00:00.000Z",
  docker: {
    engineId: "disposable-engine-1234",
    networkId: "a".repeat(64),
    databaseContainerId: "b".repeat(64),
    databaseImage: hash("c"),
    nodeImage: hash("d"),
    volumeCreatedAt: "2030-01-01T08:00:00Z",
  },
  database: {
    clusterId: "1234567890123456",
    ip: "172.20.8.2",
    certificate: hash("e"),
    ca: hash("f"),
    version: "18.6",
    observerRole: "phase2e_observer",
    writerRole: "phase2e_writer",
    tls: "verify-full",
  },
};
const names = { ...identity(proof.runId), root: "/run/user/1001/test" };
const fixture = (value = proof) => Buffer.from(JSON.stringify(value));
const admit = (value = proof, machine = host, timestamp = now, pin) => {
  const bytes = fixture(value);
  return verifyEnrollment(bytes, pin ?? sha(bytes), machine, timestamp);
};
const appId = "1".repeat(64);
const labels = { [ownerLabel]: proof.runId };
const volume = {
  Name: names.volume,
  Labels: labels,
  Scope: "local",
  Driver: "local",
  Options: null,
  CreatedAt: proof.docker.volumeCreatedAt,
  Mountpoint: "/var/lib/" + names.project + "/volumes/" + names.volume + "/_data",
};
const network = {
  Id: proof.docker.networkId,
  Name: names.network,
  Labels: labels,
  Internal: true,
  Driver: "bridge",
  Scope: "local",
  EnableIPv6: false,
  Containers: { [proof.docker.databaseContainerId]: {} },
};
const instance = {
  Id: appId,
  Name: "/" + names.project + "-app",
  Image: hash("a"),
  Path: "node",
  Args: ["-e", startup],
  HostConfig: {
    NetworkMode: proof.docker.networkId,
    Privileged: false,
    PortBindings: {},
    RestartPolicy: { Name: "no" },
    ReadonlyRootfs: true,
    CapDrop: ["ALL"],
    LogConfig: { Type: "json-file" },
  },
  NetworkSettings: {
    Networks: { [names.network]: { NetworkID: proof.docker.networkId } },
    Ports: {},
  },
  Config: {
    Labels: { ...labels, [projectLabel]: names.project, [serviceLabel]: "app" },
    Env: ["PHASE2E_RUN_ID=" + proof.runId, "NODE_ENV=production"],
    User: "1000:1000",
    Tty: false,
  },
  Mounts: [],
  State: { Running: true, StartedAt: "2030-01-01T10:00:00.000000000Z" },
};

test("admits only exact, current, independently pinned enrollment matching the Linux VM", () => {
  assert.deepEqual(admit(), proof);
  assert.throws(() => admit(proof, host, now, hash("0")), /proof_digest_mismatch/);
  assert.throws(
    () => admit(proof, { ...host, machineId: "b".repeat(32) }),
    /disposable_vm_identity_mismatch/,
  );
  assert.throws(
    () => admit(proof, { ...host, platform: "win32" }),
    /disposable_vm_identity_mismatch/,
  );
  assert.throws(() => admit(proof, { ...host, uid: 0 }), /disposable_vm_identity_mismatch/);
  assert.throws(
    () => admit(proof, host, Date.parse(proof.expiresAt)),
    /proof_window_or_scope_invalid/,
  );
  assert.throws(
    () => admit({ ...proof, epochId: proof.datasetId }),
    /proof_window_or_scope_invalid/,
  );
  for (const key of ["databaseContainerId", "engineId", "networkId"]) {
    const { [key]: _, ...docker } = proof.docker;
    assert.throws(() => admit({ ...proof, docker }));
  }
});

test("rejects ambient Docker, Git, PostgreSQL and TLS overrides", () => {
  checkAmbient({ PATH: "ignored", DATABASE_URL: "" });
  for (const name of [
    "DOCKER_HOST",
    "DOCKER_CONTEXT",
    "DOCKER_CONFIG",
    "BUILDX_CONFIG",
    "GIT_DIR",
    "DATABASE_URL",
    "PGHOST",
    "PGSERVICE",
    "PGSSLROOTCERT",
    "DISPATCH_OBSERVER_DATABASE_URL",
    "NODE_OPTIONS",
    "NODE_TLS_REJECT_UNAUTHORIZED",
    "HTTPS_PROXY",
  ]) {
    assert.throws(
      () => checkAmbient({ [name]: "unsafe-value" }),
      /ambient_target_or_override_present/,
    );
  }
  assert.throws(() => parseArguments(["cleanup", "--all", "yes"]), /unknown_command/);
  assert.throws(() => parseArguments(["preflight", "--proof", "missing"]), /wrong_argument_count/);
});

test("requires distinct synthetic UUIDs and exclusive offline custody paths", () => {
  const synthetic = {
    primary: id(6),
    duplicate: id(7),
    failed: id(8),
    system: id(9),
    otherSystem: id(10),
  };
  assert.deepEqual(scenario.parse(synthetic), synthetic);
  assert.throws(() => scenario.parse({ ...synthetic, failed: synthetic.primary }));
  const base = tmpdir();
  separatePaths([join(base, "custody"), join(base, "other")]);
  assert.throws(
    () => separatePaths([join(base, "custody", "child"), join(base, "custody")]),
    /custody_paths_overlap/,
  );
});

test("requires the test TLS profile and exact observer role, host, database and port", () => {
  const password = "a".repeat(64);
  const url =
    "postgresql://phase2e_observer:" + password + "@" + names.host + ":5432/" + names.database;
  assert.equal(assertObserverUrl(url, proof, names), password);
  for (const wrong of [
    url.replace(names.host, "prod-db.example.com"),
    url.replace(names.database, "droneint"),
    url.replace("phase2e_observer", "phase2e_writer"),
    url.replace(":5432", ":5433"),
    url.replace(":5432", ""),
    url + "?sslmode=disable",
    url.replace(password, ""),
  ]) {
    assert.throws(() => assertObserverUrl(wrong, proof, names), /observer_target_mismatch/);
  }
  for (const props of [
    { tls: undefined },
    { tls: "require" },
    { observerRole: undefined },
    { observerRole: "phase2e_writer" },
  ])
    assert.throws(() => admit({ ...proof, database: { ...proof.database, ...props } }));
});

test("the dedicated TLS options require both hostname and leaf bytes", () => {
  const raw = Buffer.from("synthetic certificate bytes");
  const trusted = pinnedPostgresTls(names.host, { ca: "synthetic CA", certificate: sha(raw) });
  const certificate = { subjectaltname: "DNS:" + names.host, raw };
  assert.equal(trusted.rejectUnauthorized, true);
  assert.equal(trusted.checkServerIdentity(names.host, certificate), undefined);
  assert.match(
    trusted.checkServerIdentity(names.host, { ...certificate, raw: Buffer.from("changed") })
      .message,
    /pin mismatch/,
  );
  assert.equal(
    trusted.checkServerIdentity(names.host, { ...certificate, subjectaltname: "DNS:other.test" })
      .code,
    "ERR_TLS_CERT_ALTNAME_INVALID",
  );
});

test("rejects same-name volume, foreign network membership and unexpected runtime mounts", () => {
  assertVolume(volume, proof, names);
  assertNetwork(network, proof, names, [proof.docker.databaseContainerId, appId]);
  assertContainer(instance, appId, proof, names, true, volume);
  for (const patch of [
    { Labels: {} },
    { Mountpoint: "/var/lib/docker/volumes/pgdata" },
    { Options: { device: "/data" } },
  ])
    assert.throws(
      () => assertVolume({ ...volume, ...patch }, proof, names),
      /volume_ownership_unconfirmed/,
    );
  assert.throws(
    () => assertNetwork({ ...network, Internal: false }, proof, names, []),
    /network_ownership_or_membership_unconfirmed/,
  );
  assert.throws(
    () =>
      assertNetwork(
        { ...network, Containers: { ...network.Containers, foreign: {} } },
        proof,
        names,
        [proof.docker.databaseContainerId],
      ),
    /network_ownership_or_membership_unconfirmed/,
  );
  assert.throws(
    () =>
      assertContainer(
        { ...instance, Mounts: [{ Type: "bind", Source: "/var/run/docker.sock" }] },
        appId,
        proof,
        names,
        true,
        volume,
      ),
    /application_profile_unconfirmed/,
  );
  for (const restricted of [
    { Privileged: true },
    { Tmpfs: { "/app": "rw" } },
    { PortBindings: { "80/tcp": [{ HostIp: "0.0.0.0" }] } },
  ])
    assert.throws(
      () =>
        assertContainer(
          { ...instance, HostConfig: { ...instance.HostConfig, ...restricted } },
          appId,
          proof,
          names,
          true,
          volume,
        ),
      /container_ownership_or_runtime_unconfirmed/,
    );
});

test("never contacts an untrusted context or inventories an engine with mismatched identity", () => {
  const calls = [];
  let endpoint = "unix:///var/run/docker.sock";
  const guard = dockerGuard(proof, names, {
    uid: 1001,
    socket: () => [1, 2],
    execute(binary, args, settings) {
      calls.push(args);
      assert.equal(binary, "/usr/bin/docker");
      assert.deepEqual(Object.keys(settings.env).sort(), ["DOCKER_CONFIG", "LANG", "PATH", "TZ"]);
      const stdout =
        args[0] === "context"
          ? endpoint
          : JSON.stringify(["other-engine", "linux", "/var/lib/" + names.project]);
      return { status: 0, stdout: Buffer.from(stdout) };
    },
  });
  assert.throws(() => guard.inventory(), /docker_context_endpoint_mismatch/);
  assert.equal(calls.length, 1);
  endpoint = pinnedEndpoint(names);
  assert.throws(() => guard.inventory(), /docker_engine_identity_mismatch/);
  assert.deepEqual(
    calls.map((args) => args[0]),
    ["context", "context", "--host"],
  );
  assert.throws(() => guard.lifecycle("rm", appId), /unsafe_lifecycle_operation/);
  assert.throws(
    () => guard.build(["--context", names.context, "volume", "rm", names.volume]),
    /build_command_rejected/,
  );
  assert.throws(
    () => guard.observe(["--host", endpoint, "container", "inspect", "foreign"], appId),
    /observer_command_rejected/,
  );
  assert.equal(calls.length, 3);
});

test("detects a changed private socket before context discovery", () => {
  let inode = 0;
  const guard = dockerGuard(proof, names, {
    uid: 1001,
    socket: () => [1, inode++],
    execute: () => assert.fail("changed endpoint must not execute a Docker command"),
  });
  assert.throws(() => guard.inventory(), /docker_socket_replaced/);
});

const logSince = "2026-03-01T10:01:02.124Z";
const logUntil = "2026-03-01T10:01:02.125Z";
const fullPrecisionStart = "2026-03-01T10:01:02.123456789Z";
const logLine = (timestamp) => Buffer.from(timestamp + " [dispatch-capture] synthetic\n");

function mockLogExport({
  startedAt = fullPrecisionStart,
  afterExport = startedAt,
  stdout = logLine("2026-03-01T10:01:02.124000001Z"),
} = {}) {
  const database = {
    ...instance,
    Id: proof.docker.databaseContainerId,
    Name: "/" + names.databaseContainer,
    Image: proof.docker.databaseImage,
    Config: {
      Labels: labels,
      Env: ["POSTGRES_DB=" + names.database, "POSTGRES_USER=phase2e_admin", "PG_VERSION=18.6"],
    },
    NetworkSettings: {
      Networks: {
        [names.network]: {
          NetworkID: proof.docker.networkId,
          IPAddress: proof.database.ip,
          Aliases: [names.host],
        },
      },
    },
    Mounts: [
      {
        Type: "volume",
        Name: names.volume,
        Source: volume.Mountpoint,
        Destination: "/var/lib/postgresql",
        RW: true,
      },
    ],
  };
  const logCommands = [];
  const response = (bytes) => ({
    status: 0,
    stdout: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
    stderr: Buffer.alloc(0),
  });
  const guard = dockerGuard(proof, names, {
    uid: 1001,
    socket: () => [1, 2],
    readCreation(path, uid) {
      assert.equal(path, names.root + "/app-created.json");
      assert.equal(uid, 1001);
      return {
        id: appId,
        image: instance.Image,
        runId: proof.runId,
        engine: proof.docker.engineId,
      };
    },
    execute(binary, args) {
      assert.equal(binary, "/usr/bin/docker");
      if (args[0] === "context") return response(pinnedEndpoint(names));
      assert.deepEqual(args.slice(0, 2), ["--host", pinnedEndpoint(names)]);
      const [kind, operation, ...rest] = args.slice(2);
      if (kind === "info")
        return response(
          JSON.stringify([proof.docker.engineId, "linux", "/var/lib/" + names.project]),
        );
      if (kind === "network" && operation === "inspect") return response(JSON.stringify([network]));
      if (kind === "volume" && operation === "ls") return response(names.volume);
      if (kind === "volume" && operation === "inspect") return response(JSON.stringify([volume]));
      if (kind === "container" && operation === "ls") {
        const db = proof.docker.databaseContainerId;
        return response(rest.includes("--filter") ? db : db + "\n" + appId);
      }
      if (kind === "container" && operation === "inspect") {
        if (rest[0] === database.Id) return response(JSON.stringify([database]));
        assert.deepEqual(rest, [appId]);
        const start = logCommands.length ? afterExport : startedAt;
        return response(
          JSON.stringify([{ ...instance, State: { ...instance.State, StartedAt: start } }]),
        );
      }
      if (kind === "container" && operation === "logs") {
        logCommands.push(rest);
        return response(stdout);
      }
      assert.fail("unexpected mocked Docker command");
    },
  });
  return { guard, logCommands, stdout };
}

test("refuses a lower bound in the start millisecond before issuing Docker logs", () => {
  const { guard, logCommands } = mockLogExport();
  assert.throws(
    () => guard.logs(appId, "2026-03-01T10:01:02.123Z", logUntil),
    /log_window_outside_live_generation/,
  );
  assert.deepEqual(logCommands, []);
});

test("refuses unavailable or malformed Docker starts before issuing Docker logs", () => {
  for (const startedAt of [null, "0001-01-01T00:00:00Z", "2026-02-30T10:01:02.123456789Z"]) {
    const { guard, logCommands } = mockLogExport({ startedAt });
    assert.throws(
      () => guard.logs(appId, logSince, logUntil),
      /log_window_outside_live_generation/,
    );
    assert.deepEqual(logCommands, []);
  }
});

test("returns exact bytes from a window after the full-precision start", () => {
  const { guard, logCommands, stdout } = mockLogExport();
  assert.deepEqual(guard.logs(appId, logSince, logUntil), stdout);
  assert.deepEqual(logCommands, [
    ["--timestamps", "--since", logSince, "--until", logUntil, appId],
  ]);
});

test("discards Docker logs when the generation changes within the same millisecond", () => {
  const { guard, logCommands } = mockLogExport({ afterExport: "2026-03-01T10:01:02.123456790Z" });
  assert.throws(() => guard.logs(appId, logSince, logUntil), /log_export_unconfirmed/);
  assert.equal(logCommands.length, 1);
});

test("rejects timestamps just outside the admitted window before returning Docker log bytes", () => {
  for (const timestamp of ["2026-03-01T10:01:02.123999999Z", "2026-03-01T10:01:02.125000001Z"]) {
    const { guard, logCommands } = mockLogExport({ stdout: logLine(timestamp) });
    assert.throws(() => guard.logs(appId, logSince, logUntil), /log_timestamp_outside_window/);
    assert.equal(logCommands.length, 1);
  }
});

test("retains exact bytes and rejects clobbering and altered file bodies", () => {
  const parent = mkdtempSync(join(tmpdir(), "phase2e-test-"));
  const directory = join(parent, "owned");
  mkdirSync(directory);
  const bytes = Buffer.from('{"version":1}\n');
  const expected = sha(bytes);
  const target = join(directory, expected.replace(":", "-") + ".json");
  try {
    assert.deepEqual(publishBytes(directory, bytes, "json"), {
      digest: expected,
      file: expected.replace(":", "-") + ".json",
    });
    assert.deepEqual(readPin(directory, expected), bytes);
    assert.throws(() => publishBytes(directory, bytes, "json"), /EEXIST/);
    assert.deepEqual(readFileSync(target), bytes);
    writeFileSync(target, "tampered");
    assert.throws(() => readPin(directory, expected), /input_pin_mismatch/);
  } finally {
    unlinkSync(target);
    rmdirSync(directory);
    rmdirSync(parent);
  }
});

test("the PID 1 relay forwards framed bytes to actual stdout only on container loopback", () => {
  const output = [];
  const socket = new EventEmitter();
  socket.setTimeout = () => {};
  socket.destroy = () => {
    socket.destroyed = true;
  };
  new Function("require", "process", startup)(
    (name) => {
      if (name === "node:string_decoder") return { StringDecoder: TextDecoderAdapter };
      return {
        createServer: (listen) => ({
          listen(port, host) {
            assert.equal(port, 31649);
            assert.equal(host, "127.0.0.1");
            listen(socket);
          },
        }),
      };
    },
    { stdout: { write: (line) => output.push(line) } },
  );
  socket.emit("data", Buffer.from("[dispatch-"));
  socket.emit("data", Buffer.from("capture] event\n"));
  assert.deepEqual(output, ["[dispatch-capture] event\n"]);
  socket.emit("data", Buffer.from("not-capture\n"));
  assert.equal(socket.destroyed, true);
  assert.equal(output.length, 1);
});

class TextDecoderAdapter {
  write(bytes) {
    return bytes.toString();
  }
}

test("the real worker's complete entry bundles without invoking it", async () => {
  const compilation = await build({
    entryPoints: [
      fileURLToPath(new URL("../../src/test/fixtures/phase-2e-worker.server.ts", import.meta.url)),
    ],
    bundle: true,
    write: false,
    target: "node22",
    platform: "node",
    format: "cjs",
    logLevel: "silent",
  });
  assert.equal(compilation.outputFiles.length, 1);
  assert.ok(compilation.outputFiles[0].contents.length < 8 * 2 ** 20);
  assert.match(compilation.outputFiles[0].text, /writer_scope_unconfirmed/);
});
