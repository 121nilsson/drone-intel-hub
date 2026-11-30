import { spawnSync } from "node:child_process";
import { posix } from "node:path";

export const fullContainerId = /^[a-f0-9]{64}$/;
export const engineImageId = /^sha256:[a-f0-9]{64}$/;
export const engineId = /^[a-zA-Z0-9:-]{12,128}$/;
export const contextName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
export const projectLabel = "com.docker.compose.project";
export const serviceLabel = "com.docker.compose.service";
export const runtimeProfile = "drone-intel-hub";

const maxCandidates = 64;
const contextEndpoint = "{{.Endpoints.docker.Host}}";
const engineFormat = "[{{json .ID}},{{json .OSType}}]";
const identityFormat = [
  '"id":{{json .Id}}',
  '"image":{{json .Image}}',
  '"created":{{json .Created}}',
  '"status":{{json .State.Status}}',
  '"running":{{json .State.Running}}',
  '"started":{{json .State.StartedAt}}',
  `"project":{{json (index .Config.Labels "${projectLabel}")}}`,
  `"service":{{json (index .Config.Labels "${serviceLabel}")}}`,
];

// Docker evaluates command and host configuration comparisons before emitting the projection.
// The mount destinations are classified locally and discarded before anything is published.
const profileFormat =
  '"runtime":{' +
  [
    '"startup":{{and (eq .Path "docker-entrypoint.sh") ' +
      '(eq (len .Args) 2) (eq (index .Args 0) "node") ' +
      '(eq (index .Args 1) ".output/server/index.mjs") (eq .Config.WorkingDir "/app")}}',
    '"standard":{{and (eq .HostConfig.Runtime "runc") (not .HostConfig.Privileged) ' +
      '(ne (json (index .HostConfig "Init")) "true")}}',
    '"mounts":[{{range $index, $mount := .Mounts}}{{if $index}},{{end}}' +
      "[{{json $mount.Type}},{{json $mount.Destination}}]{{end}}]",
    '"tmpfs": [{{range $destination, $_ := (index .HostConfig "Tmpfs")}}{{json $destination}},{{end}}null]',
  ].join(",") +
  "}";

const codePaths = [
  "/app/.output",
  "/app/migrations",
  "/app/src/test/fixtures",
  "/usr/local",
  "/usr/bin",
  "/usr/lib",
  "/bin",
  "/lib",
  "/etc/ld.so.preload",
];
const configOrDataPaths = ["/app/config", "/app/data", "/run/secrets", "/tmp", "/var/log"];
const mountTypes = new Set(["bind", "volume", "tmpfs", "image"]);
const containsPath = (root, path) => root === "/" || root === path || path.startsWith(`${root}/`);

function classifyMounts(mounts, tmpfs) {
  if (!Array.isArray(mounts) || !Array.isArray(tmpfs) || tmpfs.at(-1) !== null) {
    return { state: "unavailable" };
  }
  const counts = {
    state: "assessed",
    codeOverlays: 0,
    configurationOrData: 0,
    other: 0,
    unknown: 0,
  };
  const seen = new Set();
  for (const mount of [...mounts, ...tmpfs.slice(0, -1).map((path) => ["tmpfs", path])]) {
    if (!Array.isArray(mount) || mount.length !== 2) {
      counts.unknown++;
      continue;
    }
    const [type, path] = mount;
    if (
      typeof path !== "string" ||
      !path.startsWith("/") ||
      path.length > 4096 ||
      /[\x00-\x1f\x7f]/.test(path) ||
      posix.normalize(path) !== path
    ) {
      counts.unknown++;
      continue;
    }
    const target = path === "/" ? path : path.replace(/\/$/, "");
    if (seen.has(target) && type === "tmpfs") continue;
    seen.add(target);
    if (codePaths.some((root) => containsPath(target, root) || containsPath(root, target))) {
      counts.codeOverlays++;
    } else if (!mountTypes.has(type)) {
      counts.unknown++;
    } else if (configOrDataPaths.some((root) => containsPath(root, target))) {
      counts.configurationOrData++;
    } else {
      counts.other++;
    }
  }
  return counts;
}

export function assessRuntime(profile, raw) {
  if (!profile) return { state: "limited", reason: "profile_not_selected" };
  const startup =
    typeof raw?.startup !== "boolean"
      ? "unavailable"
      : raw.startup
        ? "matches_profile"
        : "differs_from_profile";
  const executionConfig =
    typeof raw?.standard !== "boolean" ? "unavailable" : raw.standard ? "standard" : "unsupported";
  const mounts = classifyMounts(raw?.mounts, raw?.tmpfs);
  const findings = startup === "differs_from_profile" || (mounts.codeOverlays ?? 0) > 0;
  const limited =
    startup === "unavailable" ||
    executionConfig !== "standard" ||
    mounts.state === "unavailable" ||
    mounts.unknown > 0 ||
    mounts.other > 0;
  return {
    profile,
    state: limited ? "limited" : "assessed",
    findings,
    startup,
    executionConfig,
    mounts,
  };
}

export class DockerObservationError extends Error {
  constructor(reason, scopeLost = false) {
    super(reason);
    this.scopeLost = scopeLost;
  }
}

function executeDocker(args, env) {
  const result = spawnSync("docker", args, {
    env,
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 128 * 1024,
    windowsHide: true,
  });
  if (result.status !== 0 || result.error) throw new Error("Docker command failed");
  return result.stdout.trim();
}

export function openDocker(run = executeDocker) {
  const context = () => run(["context", "show"]);
  const endpoint = (name) => run(["context", "inspect", name, "--format", contextEndpoint]);
  const name = context();
  if (!contextName.test(name)) throw new DockerObservationError("unsupported_docker_context", true);
  const host = endpoint(name);
  const isUnix = /^unix:\/\/\/[^\x00-\x1f\x7f]+$/.test(host);
  const isPipe = /^npipe:\/\/\/\/\.\/pipe\/[a-zA-Z0-9_.-]+$/.test(host);
  if (!isUnix && !isPipe) throw new DockerObservationError("unsupported_docker_endpoint", true);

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
  // Pin the actual local endpoint so context edits cannot silently redirect a data command.
  const pinned = (...args) => run(["--host", host, ...args], env);
  function identity() {
    const output = pinned("info", "--format", engineFormat);
    let info;
    try {
      info = JSON.parse(output);
    } catch {
      throw new DockerObservationError("engine_identity_unavailable", true);
    }
    if (
      !Array.isArray(info) ||
      info.length !== 2 ||
      typeof info[0] !== "string" ||
      !engineId.test(info[0])
    ) {
      throw new DockerObservationError("engine_identity_unavailable", true);
    }
    if (info[1] !== "linux") throw new DockerObservationError("unsupported_engine_os", true);
    return info[0];
  }
  const id = identity();
  function checkpoint() {
    try {
      if (context() !== name || endpoint(name) !== host || identity() !== id) {
        throw new DockerObservationError("docker_scope_changed", true);
      }
    } catch (error) {
      if (error instanceof DockerObservationError && error.message === "docker_scope_changed")
        throw error;
      throw new DockerObservationError("docker_scope_unconfirmed", true);
    }
  }
  function read(reason, ...args) {
    checkpoint();
    let result;
    try {
      result = pinned(...args);
    } catch {
      checkpoint();
      throw new DockerObservationError(reason);
    }
    const observedAt = new Date().toISOString();
    checkpoint();
    return { result, observedAt };
  }
  function inspectProjected(id, fields) {
    const { result, observedAt } = read(
      "container_inspection_failed",
      "container",
      "inspect",
      "--format",
      `{${fields.join(",")}}`,
      id,
    );
    try {
      return { data: JSON.parse(result), observedAt };
    } catch {
      throw new DockerObservationError("malformed_container_inspection");
    }
  }

  return {
    engine: {
      kind: "docker_engine",
      id,
      context: name,
      transport: isUnix ? "unix_socket" : "named_pipe",
      os: "linux",
    },
    list({ project, service }) {
      const { result } = read(
        "container_discovery_failed",
        "container",
        "ls",
        "--all",
        "--no-trunc",
        "--quiet",
        "--filter",
        `label=${projectLabel}=${project}`,
        "--filter",
        `label=${serviceLabel}=${service}`,
      );
      const ids = result === "" ? [] : result.split(/\r?\n/);
      if (ids.length > maxCandidates) throw new DockerObservationError("candidate_limit_exceeded");
      if (ids.some((id) => !fullContainerId.test(id)) || new Set(ids).size !== ids.length) {
        throw new DockerObservationError("malformed_container_listing");
      }
      return ids.sort();
    },
    inspect(id, profile) {
      if (profile) {
        try {
          return inspectProjected(id, [...identityFormat, profileFormat]);
        } catch (error) {
          if (!(error instanceof DockerObservationError) || error.scopeLost) throw error;
          // A client that cannot project optional runtime fields can still return a fresh
          // identity-only sample. Runtime assessments always come from the same inspect as identity.
        }
      }
      return inspectProjected(id, identityFormat);
    },
  };
}
