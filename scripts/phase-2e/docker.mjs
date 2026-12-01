import { lstatSync, realpathSync, writeFileSync } from "node:fs";
import { captureTime } from "../../src/entities/dispatch/capture-contract.ts";
import { dockerTimestamp } from "../lib/docker-observation-evidence.mjs";
import { capturePort } from "./contract.ts";
import {
  controlledRun,
  digest,
  fullId,
  ownerLabel,
  pinnedEndpoint,
  projectLabel,
  serviceLabel,
  socketIdentity,
  stopUnless,
  localPath,
  boundedFile,
} from "./isolation.mjs";

export const startup = [
  "const {createServer} = require('node:net');",
  "const {StringDecoder} = require('node:string_decoder');",
  "createServer(socket => {",
  "  const decoder = new StringDecoder('utf8');",
  "  let pending = '', received = 0, lines = 0;",
  "  socket.setTimeout(5000, () => socket.destroy());",
  "  socket.on('error', () => socket.destroy());",
  "  socket.on('data', chunk => {",
  "    received += chunk.length;",
  "    if (received > 4096) return socket.destroy();",
  "    pending += decoder.write(chunk);",
  "    const framed = pending.split('\\n');",
  "    pending = framed.pop();",
  "    for (const line of framed) {",
  "      if (++lines > 3 || !line.startsWith('[dispatch-capture] ') || line.length > 1024) return socket.destroy();",
  "      process.stdout.write(line + '\\n');",
  "    }",
  "  });",
  "}).listen(" + capturePort + ", '127.0.0.1');",
].join("\n");
const projectMount = "/var/lib/postgresql";
const limit = 2 ** 21;

function owned(labels, proof) {
  return labels?.[ownerLabel] === proof.runId;
}

export function assertNetwork(network, proof, names, allowed) {
  const members = Object.keys(network.Containers ?? {});
  stopUnless(
    network.Id === proof.docker.networkId &&
      network.Name === names.network &&
      owned(network.Labels, proof) &&
      network.Internal === true &&
      network.Driver === "bridge" &&
      network.Scope === "local" &&
      network.EnableIPv6 === false &&
      members.includes(proof.docker.databaseContainerId) &&
      members.every((id) => allowed.includes(id)),
    "network_ownership_or_membership_unconfirmed",
  );
}

export function assertVolume(volume, proof, names) {
  stopUnless(
    volume.Name === names.volume &&
      owned(volume.Labels, proof) &&
      volume.Driver === "local" &&
      volume.Scope === "local" &&
      volume.CreatedAt === proof.docker.volumeCreatedAt &&
      Object.keys(volume.Options ?? {}).length === 0 &&
      volume.Mountpoint === "/var/lib/" + names.project + "/volumes/" + names.volume + "/_data",
    "volume_ownership_unconfirmed",
  );
}

export function assertContainer(container, id, proof, names, app, volume) {
  const host = container.HostConfig;
  const config = container.Config;
  const networks = container.NetworkSettings;
  const attached = networks?.Networks?.[names.network];
  const networkCount = Object.keys(networks?.Networks ?? {}).length;
  const pendingAttachment =
    app &&
    container.State?.Running === false &&
    (networkCount === 0 || (networkCount === 1 && attached?.NetworkID === ""));
  const knownNetwork =
    (pendingAttachment || (networkCount === 1 && attached?.NetworkID === proof.docker.networkId)) &&
    [names.network, proof.docker.networkId].includes(host?.NetworkMode);
  stopUnless(
    fullId.safeParse(id).success &&
      container.Id === id &&
      host &&
      config &&
      owned(config.Labels, proof) &&
      knownNetwork &&
      host.Privileged === false &&
      !host.PublishAllPorts &&
      Object.values(host.PortBindings ?? {}).every((bindings) => !bindings?.length) &&
      Object.values(networks?.Ports ?? {}).every((bindings) => !bindings?.length) &&
      !host.Binds?.length &&
      !host.VolumesFrom?.length &&
      !host.Devices?.length &&
      !host.DeviceRequests?.length &&
      !host.CapAdd?.length &&
      !host.ExtraHosts?.length &&
      Object.keys(host.Tmpfs ?? {}).length === 0 &&
      !["host", "container"].includes(host.PidMode?.split(":")[0]) &&
      !["host", "container"].includes(host.IpcMode?.split(":")[0]) &&
      host.RestartPolicy?.Name === "no",
    "container_ownership_or_runtime_unconfirmed",
  );
  const mounts = container.Mounts;
  stopUnless(Array.isArray(mounts) && Array.isArray(config.Env), "container_mounts_unavailable");
  if (app) {
    const slot = config.Labels[serviceLabel];
    stopUnless(
      ["app", "rollback"].includes(slot) &&
        container.Name === "/" + names.project + "-" + slot &&
        config.Labels[projectLabel] === names.project &&
        config.Env.includes("PHASE2E_RUN_ID=" + proof.runId) &&
        config.Env.every((entry) =>
          /^(?:PATH|HOSTNAME|HOME|NODE_VERSION|YARN_VERSION|D5_BUILD_GIT_SHA|D5_BUILD_ID|NODE_ENV|PORT|PHASE2E_RUN_ID)=/.test(
            entry,
          ),
        ) &&
        config.User === "1000:1000" &&
        config.Tty === false &&
        container.Path === "node" &&
        JSON.stringify(container.Args) === JSON.stringify(["-e", startup]) &&
        host.ReadonlyRootfs === true &&
        host.CapDrop?.length === 1 &&
        host.CapDrop[0] === "ALL" &&
        host.LogConfig?.Type === "json-file" &&
        mounts.length === 0 &&
        digest.safeParse(container.Image).success,
      "application_profile_unconfirmed",
    );
  } else {
    stopUnless(
      id === proof.docker.databaseContainerId &&
        container.Name === "/" + names.databaseContainer &&
        container.Image === proof.docker.databaseImage &&
        container.State?.Running === true &&
        attached.IPAddress === proof.database.ip &&
        attached.Aliases?.includes(names.host) &&
        config.Env.includes("POSTGRES_DB=" + names.database) &&
        config.Env.includes("POSTGRES_USER=phase2e_admin") &&
        config.Env.some((item) => /^PG_VERSION=18\.6(?:-[A-Za-z0-9.+~_-]+)?$/.test(item)) &&
        mounts.length === 1 &&
        mounts[0].Type === "volume" &&
        mounts[0].Name === names.volume &&
        mounts[0].Source === volume.Mountpoint &&
        mounts[0].Destination === projectMount &&
        mounts[0].RW === true,
      "database_container_or_mount_unconfirmed",
    );
  }
  return container;
}

function readCreationRecord(path, uid) {
  return JSON.parse(boundedFile(localPath(path, "file", uid), 1024).toString());
}

export function dockerGuard(
  proof,
  names,
  {
    execute = controlledRun,
    uid = process.getuid(),
    socket = socketIdentity,
    readCreation = readCreationRecord,
  } = {},
) {
  const config = names.root + "/client";
  const endpoint = pinnedEndpoint(names);
  const started = socket(names, uid);
  const wallStart = Date.now();
  const clockStart = process.hrtime.bigint();
  const env = { PATH: "/usr/bin:/bin", LANG: "C", TZ: "UTC", DOCKER_CONFIG: config };
  function invoke(flags, args, options = {}) {
    const result = execute("/usr/bin/docker", [...flags, ...args], { ...options, env });
    stopUnless(result.status === 0 && Buffer.isBuffer(result.stdout), "docker_command_failed");
    return result;
  }
  const parse = (result) => JSON.parse(result.stdout.toString("utf8"));
  const text = (result) => result.stdout.toString("utf8").trim();
  const host = ["--host", endpoint];
  // Context metadata is only needed by the existing build and observation adapters. Engine
  // commands otherwise use the exact socket independently of the client's current context.
  function checkpoint() {
    stopUnless(Date.now() < Date.parse(proof.expiresAt), "proof_expired");
    const elapsed = Number(process.hrtime.bigint() - clockStart) / 1e6;
    stopUnless(Math.abs(Date.now() - wallStart - elapsed) < 2000, "wall_clock_changed");
    stopUnless(
      JSON.stringify(socket(names, uid)) === JSON.stringify(started),
      "docker_socket_replaced",
    );
    const contextEndpoint = text(
      invoke([], ["context", "inspect", names.context, "--format", "{{.Endpoints.docker.Host}}"]),
    );
    stopUnless(contextEndpoint === endpoint, "docker_context_endpoint_mismatch");
    const info = parse(
      invoke(host, ["info", "--format", "[{{json .ID}},{{json .OSType}},{{json .DockerRootDir}}]"]),
    );
    stopUnless(
      JSON.stringify(info) ===
        JSON.stringify([proof.docker.engineId, "linux", "/var/lib/" + names.project]),
      "docker_engine_identity_mismatch",
    );
  }
  function call(args, options, byContext = false) {
    checkpoint();
    const result = invoke(byContext ? ["--context", names.context] : host, args, options);
    checkpoint();
    return result;
  }
  const inspectOne = (kind, id) => {
    const entries = parse(call([kind, "inspect", id]));
    stopUnless(Array.isArray(entries) && entries.length === 1, "inspection_ambiguous");
    return entries[0];
  };

  function inventory(appId, newlyCreated) {
    const databaseId = proof.docker.databaseContainerId;
    if (appId !== undefined) fullId.parse(appId);
    assertNetwork(inspectOne("network", names.network), proof, names, [databaseId, appId]);
    const volumeNames = text(call(["volume", "ls", "--quiet"]));
    stopUnless(volumeNames === names.volume, "unexpected_engine_volumes");
    const volume = inspectOne("volume", names.volume);
    assertVolume(volume, proof, names);
    const volumeUsers = text(
      call([
        "container",
        "ls",
        "--all",
        "--quiet",
        "--no-trunc",
        "--filter",
        "volume=" + names.volume,
      ]),
    );
    stopUnless(volumeUsers === databaseId, "volume_attachment_ambiguous");
    assertContainer(inspectOne("container", databaseId), databaseId, proof, names, false, volume);
    const containers = text(call(["container", "ls", "--all", "--quiet", "--no-trunc"])).split(
      /\r?\n/,
    );
    stopUnless(
      containers.length <= 3 &&
        containers.includes(databaseId) &&
        (appId === undefined || containers.includes(appId)) &&
        new Set(containers).size === containers.length,
      "unexpected_engine_containers",
    );
    let active;
    for (const id of containers) {
      if (id === databaseId) continue;
      fullId.parse(id);
      const instance = assertContainer(inspectOne("container", id), id, proof, names, true, volume);
      if (id !== newlyCreated) {
        const slot = instance.Config.Labels[serviceLabel];
        const recorded = readCreation(names.root + "/" + slot + "-created.json", uid);
        stopUnless(
          recorded.id === id &&
            recorded.image === instance.Image &&
            recorded.runId === proof.runId &&
            recorded.engine === proof.docker.engineId,
          "application_creation_record_mismatch",
        );
      }
      if (appId === id) active = instance;
      else stopUnless(instance.State?.Running === false, "unexpected_running_container");
    }
    return active;
  }

  return {
    inventory,
    build(args, options) {
      // Only the release adapter can supply these calls. No command or builder is accepted from
      // operator input, and only the single-node context Docker driver is admitted by that adapter.
      if (JSON.stringify(args) === JSON.stringify(["context", "show"]))
        return Buffer.from(names.context);
      if (
        JSON.stringify(args) ===
        JSON.stringify([
          "context",
          "inspect",
          names.context,
          "--format",
          "{{.Endpoints.docker.Host}}",
        ])
      ) {
        checkpoint();
        return Buffer.from(endpoint);
      }
      stopUnless(
        args[0] === "--context" &&
          args[1] === names.context &&
          ["info", "version", "buildx", "image"].includes(args[2]) &&
          (args[2] !== "image" || args[3] === "inspect") &&
          (args[2] !== "buildx" || ["inspect", "version", "build"].includes(args[3])),
        "build_command_rejected",
      );
      const building = args[2] === "buildx" && args[3] === "build";
      if (building) {
        stopUnless(
          args[args.indexOf("--network") + 1] === "none" &&
            args.includes("--pull=false") &&
            args[args.indexOf("--builder") + 1] === names.context &&
            args.at(-1) === "-",
          "offline_build_required",
        );
      }
      return call(args.slice(2), options, args[2] === "buildx").stdout;
    },
    verifyBase() {
      const result = text(call(["image", "inspect", "node:22-alpine", "--format", "{{.Id}}"]));
      stopUnless(result === proof.docker.nodeImage, "offline_base_image_mismatch");
    },
    observe(args, id) {
      if (JSON.stringify(args) === JSON.stringify(["context", "show"])) return names.context;
      if (
        JSON.stringify(args) ===
        JSON.stringify([
          "context",
          "inspect",
          names.context,
          "--format",
          "{{.Endpoints.docker.Host}}",
        ])
      ) {
        checkpoint();
        return endpoint;
      }
      const [, target, kind, verb, ...rest] = args;
      stopUnless(
        args[0] === "--host" &&
          target === endpoint &&
          ((kind === "info" && verb === "--format") ||
            (kind === "container" && verb === "ls") ||
            (kind === "container" && verb === "inspect" && rest.at(-1) === id)),
        "observer_command_rejected",
      );
      const result = text(call(args.slice(2)));
      if (kind === "container" && verb === "ls")
        stopUnless(result === id, "observation_scope_ambiguous");
      return result;
    },
    create(image, slot) {
      digest.parse(image);
      stopUnless(["app", "rollback"].includes(slot), "unsupported_application_slot");
      inventory();
      const id = text(
        call([
          "container",
          "create",
          "--name",
          names.project + "-" + slot,
          "--pull",
          "never",
          "--network",
          proof.docker.networkId,
          "--restart",
          "no",
          "--read-only",
          "--cap-drop",
          "ALL",
          "--security-opt",
          "no-new-privileges",
          "--user",
          "1000:1000",
          "--pids-limit",
          "64",
          "--memory",
          "256m",
          "--log-driver",
          "json-file",
          "--log-opt",
          "max-size=2m",
          "--log-opt",
          "max-file=1",
          "--label",
          ownerLabel + "=" + proof.runId,
          "--label",
          projectLabel + "=" + names.project,
          "--label",
          serviceLabel + "=" + slot,
          "--env",
          "PHASE2E_RUN_ID=" + proof.runId,
          "--entrypoint",
          "node",
          image,
          "-e",
          startup,
        ]),
      );
      fullId.parse(id);
      stopUnless(inventory(id, id).Image === image, "created_image_mismatch");
      writeFileSync(
        names.root + "/" + slot + "-created.json",
        JSON.stringify({
          id,
          image,
          runId: proof.runId,
          engine: proof.docker.engineId,
        }),
        { flag: "wx", mode: 0o600 },
      );
      return id;
    },
    lifecycle(operation, id) {
      stopUnless(["start", "restart", "stop"].includes(operation), "unsafe_lifecycle_operation");
      inventory(id);
      call(["container", operation, ...(operation === "start" ? [] : ["--time", "3"]), id]);
      const instance = inventory(id);
      stopUnless(instance.State?.Running === (operation !== "stop"), "lifecycle_state_unconfirmed");
      return instance.Image;
    },
    logs(id, since, until) {
      const app = inventory(id);
      const start = dockerTimestamp(app.State?.StartedAt);
      const lower = dockerTimestamp(captureTime.parse(since));
      const upper = dockerTimestamp(captureTime.parse(until));
      // The normalized UTC strings preserve Docker's fractional precision. Millisecond
      // arithmetic is only used for the wall clock and duration of the request bounds.
      stopUnless(
        app.State?.Running &&
          start &&
          lower &&
          upper &&
          lower >= start &&
          lower < upper &&
          Date.parse(until) <= Date.now() &&
          Date.parse(until) - Date.parse(since) <= 180_000,
        "log_window_outside_live_generation",
      );
      const exported = call(
        ["container", "logs", "--timestamps", "--since", since, "--until", until, id],
        { limit },
      );
      stopUnless(
        exported.stderr.length === 0 && exported.stdout.length < limit,
        "log_export_unconfirmed",
      );
      const state = inventory(id).State;
      stopUnless(
        state?.Running && state.StartedAt === app.State.StartedAt,
        "log_export_unconfirmed",
      );
      const lines = exported.stdout.toString("utf8").split("\n");
      if (lines.at(-1) === "") lines.pop();
      stopUnless(
        lines.every((line) => {
          const timestamp = dockerTimestamp(line.split(" ", 1)[0]);
          return timestamp && lower <= timestamp && timestamp <= upper;
        }),
        "log_timestamp_outside_window",
      );
      return exported.stdout;
    },
    fixture(id, input) {
      const app = inventory(id);
      stopUnless(app.State?.Running && input.length <= 8 * 2 ** 20, "worker_scope_unconfirmed");
      const result = call(
        ["container", "exec", "-i", id, "/usr/local/bin/node", "--input-type=commonjs", "-"],
        { input, timeout: 100_000, limit: 32768 },
      );
      stopUnless(
        inventory(id).State.StartedAt === app.State.StartedAt,
        "worker_generation_changed",
      );
      return result;
    },
  };
}

export function checkDockerClient(names, uid) {
  const config = names.root + "/client";
  localPath(names.root, "directory", uid);
  localPath(config, "directory", uid);
  const path = config + "/config.json";
  localPath(path, "file", uid);
  const contents = JSON.parse(boundedFile(path, 1024).toString());
  stopUnless(
    Object.keys(contents).length === 1 && contents.currentContext === names.context,
    "docker_client_config_mismatch",
  );
  for (const executable of ["/usr/bin/docker", "/usr/bin/git"]) {
    const file = lstatSync(realpathSync.native(executable));
    stopUnless(file.uid === 0 && (file.mode & 0o022) === 0 && file.isFile(), "untrusted_tool");
  }
}
