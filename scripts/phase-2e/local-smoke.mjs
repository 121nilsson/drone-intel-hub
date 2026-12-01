import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { dispatchRowRef } from "../../src/entities/dispatch/capture-projection.ts";
import { retainDispatchExcerpt } from "../../src/entities/dispatch/capture-retention.ts";
import { buildWithEvidence } from "../lib/release-evidence.mjs";
import { observeDeployment } from "../lib/docker-observation.mjs";
import { fixtureNames, stopUnless } from "./contract.ts";
import { startup } from "./docker.mjs";
import { publishBytes, publishRecord } from "./evidence.mjs";
import { fullId, ownerLabel, projectLabel, serviceLabel, sha } from "./isolation.mjs";
import { verifyLocalEvidence } from "./local-smoke-evidence.mjs";

const root = resolve(import.meta.dirname, "../..");
const desktopContext = "desktop-linux";
const desktopEndpoint = "npipe:////./pipe/dockerDesktopLinuxEngine";
const postgresTag = "postgres:18.6";
const outputLimit = 2 ** 21;

export function checkTarget(args, env, endpoint = desktopEndpoint) {
  stopUnless(
    args.length === 2 && args[0] === "--context" && args[1] === desktopContext,
    "explicit_desktop_linux_context_required",
  );
  stopUnless(endpoint === desktopEndpoint, "unexpected_docker_endpoint");
  stopUnless(
    !Object.entries(env).some(
      ([key, value]) =>
        value &&
        /^(DOCKER_|COMPOSE_|BUILDX_|BUILDKIT_|PG|POSTGRES|DATABASE_URL$|DIRECT_URL$|DISPATCH_|NODE_OPTIONS$|NODE_TLS_|NODE_EXTRA_CA_CERTS$|ESBUILD_BINARY_PATH$)/i.test(
          key,
        ),
    ),
    "ambient_docker_or_database_override",
  );
}

function command(
  tool,
  args,
  { input, timeout = 20_000, maxBuffer = outputLimit, allowed = [0], env = process.env } = {},
) {
  const result = spawnSync(tool, args, {
    cwd: root,
    input,
    timeout,
    maxBuffer,
    windowsHide: true,
    env: Object.fromEntries(
      Object.entries(env).filter(
        ([key]) =>
          !/^GIT_/i.test(key) || ["GIT_NO_REPLACE_OBJECTS", "GIT_ATTR_NOSYSTEM"].includes(key),
      ),
    ),
  });
  stopUnless(
    !result.error && allowed.includes(result.status),
    `${tool} ${tool === "docker" && args[0].startsWith("--") ? args.slice(2, 4).join(" ") : args[0]} failed (${result.error?.code ?? result.status})`,
  );
  return result.stdout;
}

async function bundle(contents) {
  const result = await build({
    stdin: { contents, resolveDir: root },
    tsconfig: join(root, "tsconfig.json"),
    platform: "node",
    target: "node22",
    format: "cjs",
    bundle: true,
    write: false,
    logLevel: "silent",
  });
  return Buffer.from(result.outputFiles[0].contents);
}

const workerEntry = `
  require('./src/test/fixtures/phase-2e-worker.server.ts').runWorker(input).then(report,
    error => fail(error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'worker_failed'));
`;
const observerEntry = `
  const { connectDispatchObserver, observeDispatchRow } = require('./src/shared/infra/postgres/dispatch-capture-observer.server.ts');
  const { observeClaimLineage } = require('./src/shared/infra/postgres/claim-lineage-observer.server.ts');
  const { verifyObserver } = require('./scripts/phase-2e/database.mjs');
  async function observe() {
    const { targets, profile, trust, password, kind } = input;
    const db = connectDispatchObserver(profile, 'postgres://' + profile.role + ':' + password + '@' + profile.host + ':5432/' + profile.database, trust);
    try {
      await verifyObserver(db, profile);
      return await Promise.all(targets.map(target => (kind === 'row' ? observeDispatchRow : observeClaimLineage)(db, {...target, profile})));
    } finally { await db.end({ timeout: 1 }); }
  }
  observe().then(report, () => fail('observer_connection_or_scope_failed'));
`;

function grants(database, writer, observer) {
  return `
CREATE ROLE phase2e_writer LOGIN PASSWORD '${writer}';
CREATE ROLE phase2e_observer LOGIN PASSWORD '${observer}';
REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE ${database} TO phase2e_observer, phase2e_writer;
GRANT USAGE ON SCHEMA public TO phase2e_observer, phase2e_writer;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO phase2e_observer, phase2e_writer;
GRANT SELECT (id, source_id, status, created_at, content_hash, rev, data) ON public.dispatches TO phase2e_observer;
GRANT SELECT (id, status, tier, rev, data) ON public.candidates TO phase2e_observer;
GRANT SELECT (id, rev, data) ON public.drones TO phase2e_observer;
GRANT SELECT, INSERT, UPDATE ON public.collection_meta TO phase2e_writer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dispatches, public.candidates, public.drones TO phase2e_writer;
ALTER ROLE phase2e_observer SET default_transaction_read_only TO on;
`;
}

function databaseStartup(host, database) {
  return `set -eu
(umask 077; mkdir /phase2e-tls
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=${host} -addext subjectAltName=DNS:${host} -keyout /phase2e-tls/server.key -out /phase2e-tls/server.crt >/dev/null 2>&1)
chown -R postgres:postgres /phase2e-tls
printf '%s\n' 'local all all trust' 'hostssl ${database} phase2e_writer,phase2e_observer all scram-sha-256' >/phase2e-tls/pg_hba.conf
chmod 0644 /phase2e-tls/pg_hba.conf
exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/phase2e-tls/server.crt -c ssl_key_file=/phase2e-tls/server.key -c hba_file=/phase2e-tls/pg_hba.conf -c log_statement=none -c log_min_error_statement=panic`;
}

async function smoke(args) {
  checkTarget(args, process.env);
  const execDocker = (args, options) => command("docker", args, options);
  const docker = (parts, options) =>
    execDocker(
      [
        ...(parts[0] === "buildx" ? ["--context", desktopContext] : ["--host", desktopEndpoint]),
        ...parts,
      ],
      options,
    );
  const endpoint = () =>
    execDocker(["context", "inspect", desktopContext, "--format", "{{.Endpoints.docker.Host}}"])
      .toString()
      .trim();
  function engineIdentity() {
    checkTarget(args, process.env, endpoint());
    const [id, os, description] = docker([
      "info",
      "--format",
      "{{.ID}}|{{.OSType}}|{{.OperatingSystem}}",
    ])
      .toString()
      .trim()
      .split("|");
    stopUnless(
      /^[a-zA-Z0-9:-]{12,128}$/.test(id) && os === "linux" && description === "Docker Desktop",
      "docker_desktop_engine_unconfirmed",
    );
    return id;
  }
  const engineId = engineIdentity();
  const [runId, datasetId, epochId] = [randomUUID(), randomUUID(), randomUUID()];
  const rows = Object.fromEntries(
    ["primary", "duplicate", "failed", "system", "otherSystem"].map((key) => [key, randomUUID()]),
  );
  const { project, host, database } = fixtureNames(runId);
  const names = {
    app: `${project}-app`,
    db: `${project}-db`,
    network: `${project}-net`,
    volume: `${project}-pg`,
    tag: `${project}:worker`,
  };
  const label = `${ownerLabel}=${runId}`;
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), `${project}-`)));
  const resources = {
    runId,
    engineId,
    context: desktopContext,
    host,
    database,
    datasetId,
    epochId,
    names,
  };
  const record = (key) =>
    writeFileSync(join(directory, key), JSON.stringify(resources, null, 2) + "\n");
  record("resources.json");
  console.log(`Evidence directory ${directory}`);

  const json = (parts, format = "{{json .}}") =>
    JSON.parse(docker([...parts, "--format", format]).toString());
  const owned = (kind, id, fields) => {
    const state = json([kind, "inspect", id], fields);
    stopUnless(state[0] === runId, `${kind}_ownership_unconfirmed`);
    return state.slice(1);
  };
  const containerFields = `[{{json (index .Config.Labels "${ownerLabel}")}},{{json .Id}},{{json .Image}},{{json .Mounts}},{{json .NetworkSettings.Networks}},{{json .HostConfig.PortBindings}}]`;
  const verifyContainer = (id, image, volume, created = false) => {
    const [actualId, actualImage, mounts, networks, ports] = owned(
      "container",
      id,
      containerFields,
    );
    stopUnless(
      actualId === id &&
        actualImage === image &&
        !Object.keys(ports ?? {}).length &&
        Object.keys(networks).length === 1 &&
        (networks[names.network]?.NetworkID === resources.networkId ||
          (created && networks[names.network]?.NetworkID === "")) &&
        (volume
          ? mounts.length === 1 &&
            mounts[0].Name === volume &&
            mounts[0].Destination === "/var/lib/postgresql"
          : mounts.length === 0),
      "container_scope_mismatch",
    );
  };
  const verifyNetwork = () => {
    const [id, name, internal, driver, members] = owned(
      "network",
      resources.networkId,
      `[{{json (index .Labels "${ownerLabel}")}},{{json .Id}},{{json .Name}},{{json .Internal}},{{json .Driver}},{{json .Containers}}]`,
    );
    stopUnless(
      id === resources.networkId &&
        name === names.network &&
        internal === true &&
        driver === "bridge" &&
        Object.keys(members ?? {}).every((id) =>
          [resources.databaseContainerId, resources.workerContainerId].includes(id),
        ),
      "network_scope_mismatch",
    );
  };
  const verifyVolume = () => {
    const [name, driver, created] = owned(
      "volume",
      names.volume,
      `[{{json (index .Labels "${ownerLabel}")}},{{json .Name}},{{json .Driver}},{{json .CreatedAt}}]`,
    );
    stopUnless(
      name === names.volume &&
        driver === "local" &&
        created &&
        (!resources.volumeCreatedAt || resources.volumeCreatedAt === created),
      "volume_scope_mismatch",
    );
    return created;
  };
  for (const [kind, filter] of [
    ["container", `name=^/${names.app}$`],
    ["container", `name=^/${names.db}$`],
    ["network", `name=^${names.network}$`],
    ["volume", `name=^${names.volume}$`],
    ["image", `reference=${names.tag}`],
  ]) {
    const ids = docker([
      kind,
      "ls",
      ...(kind === "container" ? ["--all"] : []),
      "--quiet",
      "--filter",
      filter,
    ]);
    stopUnless(!ids.toString().trim(), `${kind}_name_collision`);
  }

  // Both existing adapters resolve to the owner-selected context even if the CLI has a different default.
  const adaptedDocker = (parts, options) => {
    if (parts[0] === "context" && parts[1] === "show") return Buffer.from(desktopContext);
    if (parts[0] === "context" && parts[1] === "inspect" && parts[2] === desktopContext)
      return Buffer.from(endpoint());
    stopUnless(
      (parts[0] === "--context" && parts[1] === desktopContext) ||
        (parts[0] === "--host" && parts[1] === desktopEndpoint),
      "adapter_target_mismatch",
    );
    return docker(parts.slice(2), options);
  };
  const sourceCommit = command("git", ["rev-parse", "--verify", "HEAD^{commit}"]).toString().trim();
  resources.sourceCommit = sourceCommit;
  record("resources.json");
  const retainedPin = (path) => ({ digest: sha(readFileSync(path)), file: basename(path) });
  console.log(`Building test worker image from ${sourceCommit}`);
  const { path: buildPath, observation: built } = buildWithEvidence(
    { cwd: root, directory, sourceCommit, tag: names.tag },
    (tool, parts, settings) => {
      const options = {
        input: settings.input,
        env: settings.env,
        timeout: 600_000,
        maxBuffer: 64 * 2 ** 20,
      };
      return tool === "docker" ? adaptedDocker(parts, options) : command(tool, parts, options);
    },
  );
  stopUnless(
    engineIdentity() === engineId && built.engine.id === engineId,
    "engine_changed_during_build",
  );
  resources.workerImage = built.artifact.id;
  const buildPin = retainedPin(buildPath);
  record("resources.json");

  console.log("Starting a fresh PostgreSQL 18.6 database on the private network");
  if (
    !docker(["image", "ls", "--quiet", "--filter", `reference=${postgresTag}`])
      .toString()
      .trim()
  )
    docker(["image", "pull", postgresTag], { timeout: 240_000 });
  resources.databaseImage = json(["image", "inspect", postgresTag], "{{json .Id}}");
  stopUnless(
    /^sha256:[a-f0-9]{64}$/.test(resources.databaseImage),
    "database_image_id_unconfirmed",
  );
  resources.networkId = fullId.parse(
    docker([
      "network",
      "create",
      "--driver",
      "bridge",
      "--internal",
      "--label",
      label,
      names.network,
    ])
      .toString()
      .trim(),
  );
  record("resources.json");
  verifyNetwork();
  stopUnless(
    docker(["volume", "create", "--label", label, names.volume]).toString().trim() === names.volume,
    "volume_creation_unconfirmed",
  );
  resources.volumeCreatedAt = verifyVolume();
  record("resources.json");

  const secret = () => randomBytes(32).toString("hex");
  const writer = secret();
  const observer = secret();
  const create = (name, image, options, entrypoint, args) =>
    fullId.parse(
      docker([
        "container",
        "create",
        "--pull",
        "never",
        "--name",
        name,
        "--label",
        label,
        "--network",
        resources.networkId,
        "--log-driver",
        "json-file",
        ...options,
        "--entrypoint",
        entrypoint,
        image,
        ...args,
      ])
        .toString()
        .trim(),
    );
  resources.databaseContainerId = create(
    names.db,
    resources.databaseImage,
    [
      "--network-alias",
      host,
      "--mount",
      `type=volume,source=${names.volume},target=/var/lib/postgresql`,
      "--env",
      "POSTGRES_USER=phase2e_admin",
      "--env",
      `POSTGRES_DB=${database}`,
      "--env",
      `POSTGRES_PASSWORD=${secret()}`,
      "--env",
      "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256",
    ],
    "bash",
    ["-ec", databaseStartup(host, database)],
  );
  record("resources.json");
  verifyContainer(resources.databaseContainerId, resources.databaseImage, names.volume, true);
  verifyVolume();
  docker(["container", "start", resources.databaseContainerId]);
  verifyContainer(resources.databaseContainerId, resources.databaseImage, names.volume);

  const dbExec = (parts, options) =>
    docker(["container", "exec", "-i", resources.databaseContainerId, ...parts], options);
  const sql = (input) =>
    dbExec(
      [
        "psql",
        "--no-psqlrc",
        "-qAt",
        "-w",
        "-U",
        "phase2e_admin",
        "-d",
        database,
        "--set",
        "ON_ERROR_STOP=1",
        "--single-transaction",
        "--file=-",
      ],
      { input, timeout: 45_000 },
    )
      .toString()
      .trim();
  for (let attempt = 0; ; attempt++) {
    // The image briefly starts a socket-only server during init. Wait for the final TCP listener.
    const ready = dbExec(["pg_isready", "-h", "127.0.0.1", "-U", "phase2e_admin", "-d", database], {
      allowed: [0, 1, 2, 3],
    });
    if (ready.toString().includes("accepting connections")) break;
    stopUnless(
      json(["container", "inspect", resources.databaseContainerId], "{{json .State.Running}}"),
      "fresh_postgres_exited",
    );
    stopUnless(attempt < 29, "fresh_postgres_did_not_start");
    await delay(1000);
  }
  const [dbName, version, clusterId, ssl, relations] = sql(
    "select current_database(), current_setting('server_version_num'), system_identifier, current_setting('ssl'), (select count(*) from pg_tables where schemaname = 'public') from pg_control_system();",
  ).split("|");
  stopUnless(
    dbName === database &&
      version === "180006" &&
      /^[1-9][0-9]{15,19}$/.test(clusterId) &&
      ssl === "on" &&
      relations === "0",
    "fresh_database_identity_unconfirmed",
  );
  Object.assign(resources, { postgresVersion: version, clusterId });
  record("resources.json");
  const migrations = readdirSync(join(root, "migrations"))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  sql(
    migrations.map((file) => readFileSync(join(root, "migrations", file), "utf8")).join("\n") +
      grants(database, writer, observer),
  );
  const ca = dbExec(["cat", "/phase2e-tls/server.crt"]).toString();
  const trust = { ca, certificate: sha(new X509Certificate(ca).raw) };
  resources.tlsCertificate = trust.certificate;
  record("resources.json");

  resources.workerContainerId = create(
    names.app,
    resources.workerImage,
    [
      "--label",
      `${projectLabel}=${project}`,
      "--label",
      `${serviceLabel}=app`,
      "--user",
      "1000:1000",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--env",
      `PHASE2E_RUN_ID=${runId}`,
    ],
    "node",
    ["-e", startup],
  );
  record("resources.json");
  const appId = resources.workerContainerId;
  docker(["container", "start", appId]);
  verifyContainer(appId, resources.workerImage);
  verifyNetwork();

  function observe() {
    const result = observeDeployment(
      {
        directory,
        project,
        service: "app",
        intendedImageId: resources.workerImage,
        build: { path: buildPath, digest: buildPin.digest },
      },
      (parts) => adaptedDocker(parts).toString().trim(),
    );
    const pin = retainedPin(result.path);
    const [sample] = result.observation.containers;
    stopUnless(
      result.complete &&
        result.observation.engine.id === engineId &&
        sample?.container.id === appId,
      "deployment_evidence_unavailable",
    );
    return { observation: result.observation, execution: sample.execution, pin };
  }
  const [workerCode, observerCode] = await Promise.all([
    bundle(workerEntry),
    bundle(observerEntry),
  ]);
  function runCode(code, input, action) {
    const prelude = `const input = ${JSON.stringify(input)};\nconst report = x => require('node:fs').writeSync(1, JSON.stringify(x));\nconst fail = reason => report({ reason });\n`;
    const result = JSON.parse(
      docker(["container", "exec", "-i", appId, "node", "-"], {
        input: Buffer.concat([Buffer.from(prelude), code]),
        timeout: 85_000,
      }).toString(),
    );
    stopUnless(!result.reason, `${action}: ${result.reason}`);
    return result;
  }
  const worker = (stage) =>
    runCode(
      workerCode,
      {
        stage,
        runId,
        datasetId,
        epochId,
        clusterId,
        host,
        database,
        password: writer,
        trust,
        rows,
        reviewCandidateForReanalysis: false,
      },
      stage,
    );
  const profile = {
    id: datasetId,
    clusterId,
    host,
    port: 5432,
    database,
    role: "phase2e_observer",
  };
  const read = (kind, targets) =>
    runCode(observerCode, { kind, targets, profile, trust, password: observer }, kind);
  const before = observe();
  const enrolledAt = before.observation.observedAt;
  console.log("Collecting three synthetic dispatches and reading them with the TLS observer");
  const collected = worker("collect");
  const after = observe();
  stopUnless(
    before.execution.generation.id === after.execution.generation.id,
    "capture_generation_changed",
  );
  const bytes = docker([
    "container",
    "logs",
    "--timestamps",
    "--since",
    enrolledAt,
    "--until",
    after.observation.startedAt,
    appId,
  ]);
  const excerpt = publishBytes(directory, bytes, "log");
  const stream = { kind: "docker_timestamped_stdout", engineId, containerId: appId };
  const retained = retainDispatchExcerpt(bytes, stream, new Date().toISOString());
  stopUnless(
    retained.receipts.length === 3 &&
      retained.malformedCaptureLines === 0 &&
      retained.excerptStatus === "framed" &&
      bytes.toString().split("\n").length === 4 &&
      retained.receipts.every(({ event }) => event.epochId === epochId),
    "capture_receipts_incomplete",
  );
  const targets = ["primary", "duplicate", "failed"].map((key) => {
    const dispatchId = `${runId}|${rows[key]}`;
    const receipt = retained.receipts.find(
      ({ event }) => event.rowRef === dispatchRowRef(dispatchId, event.captureId),
    );
    stopUnless(receipt, "dispatch_receipt_unmatched");
    return { dispatchId, receipt, receiptDigest: publishRecord(directory, receipt).digest };
  });
  const observedRows = read("row", targets);
  const rowPins = observedRows.map((record) => publishRecord(directory, record));
  stopUnless(
    observedRows.map((record) => record.row.state).join() === "found,found,absent",
    "unexpected_observed_rows",
  );
  const processed = worker("process");
  const moved = worker("move");
  const selected = moved.occurrences.find((item) => item.moved && item.candidateId);
  const peer = moved.occurrences.find((item) => item.filed);
  stopUnless(
    processed.candidates.length === 2 &&
      processed.occurrences.filter((item) => item.candidateId).length === 2 &&
      selected &&
      peer,
    "processing_or_move_incomplete",
  );
  const occurrence = ({ droneId, specKey, claimId }) => ({ droneId, specKey, claimId });
  const [primary] = targets;
  const lineageTargets = moved.occurrences
    .filter((item) => item.candidateId && !item.filed)
    .map((item) => ({
      receipt: primary.receipt,
      receiptDigest: primary.receiptDigest,
      selector: {
        dispatchId: primary.dispatchId,
        candidateId: item.candidateId,
        claim: occurrence(item),
        ...(item.moved && { movePeer: occurrence(peer) }),
      },
    }));
  docker(["container", "restart", "--timeout", "2", appId]);
  const restarted = observe();
  stopUnless(
    restarted.execution.generation.id !== after.execution.generation.id,
    "restart_generation_unchanged",
  );
  const lineage = read("lineage", lineageTargets);
  const lineagePins = lineage.map((record) => publishRecord(directory, record));
  stopUnless(
    lineage.length === 2 &&
      lineage.every(
        (record) =>
          record.snapshot.state === "observed" &&
          record.snapshot.dispatch.lineage.state === "present" &&
          record.snapshot.candidate.state === "found",
      ),
    "persisted_lineage_unavailable",
  );
  const producer = publishRecord(directory, {
    workerDigest: sha(workerCode),
    collected,
    processed,
    moved,
  });
  const verification = verifyLocalEvidence({
    directory,
    command,
    built,
    buildPin,
    before,
    after,
    restarted,
    stream,
    epochId,
    profile,
    primary,
    targets,
    rowPins,
    lineage,
    lineagePins,
    enrolledAt,
  });
  const result = {
    ...resources,
    excerpt,
    rowPins,
    lineagePins,
    producer,
    started: before.execution.generation.id,
    restarted: restarted.execution.generation.id,
    ...verification,
    cleanup: "pending",
  };
  const resultPath = join(directory, "result.json");
  const writeResult = () => writeFileSync(resultPath, JSON.stringify(result, null, 2) + "\n");
  writeResult();

  stopUnless(engineIdentity() === engineId, "engine_changed_before_cleanup");
  verifyNetwork();
  verifyVolume();
  for (const [id, image, volume] of [
    [appId, resources.workerImage, undefined],
    [resources.databaseContainerId, resources.databaseImage, names.volume],
  ]) {
    verifyContainer(id, image, volume);
    docker(["container", "stop", "--timeout", "5", id]);
    docker(["container", "rm", id]);
  }
  verifyNetwork();
  docker(["network", "rm", resources.networkId]);
  verifyVolume();
  docker(["volume", "rm", names.volume]);
  stopUnless(
    json(["image", "inspect", names.tag], "{{json .Id}}") === resources.workerImage,
    "image_tag_changed",
  );
  docker(["image", "rm", names.tag]);
  result.cleanup = "owned_containers_network_volume_and_worker_tag_removed";
  writeResult();
  console.log(`Local smoke passed. Result ${resultPath}`);
}

if (import.meta.main) {
  smoke(process.argv.slice(2)).catch((error) => {
    console.error(`Local smoke failed. ${error.message}`);
    process.exitCode = 1;
  });
}
