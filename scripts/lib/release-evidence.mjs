import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, sep } from "node:path";

const gitId = /^[a-f0-9]{40}$/;
const imageId = /^sha256:[a-f0-9]{64}$/;
const dockerVersion = /^v?\d+\.\d+\.\d+[a-zA-Z0-9.+-]*$/;
const maxEvidenceBytes = 512 * 1024;
export const digestOf = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const imageFields = [
  "{{json .Id}}",
  "{{json .Os}}",
  "{{json .Architecture}}",
  '{{json (index .Config.Labels "org.opencontainers.image.revision")}}',
  '{{json (index .Config.Labels "org.opencontainers.image.version")}}',
];

function execute(command, args, options) {
  const result = spawnSync(command, args, {
    ...options,
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.status !== 0 || result.error) {
    throw new Error(`${command} ${args[0]} failed (${result.error?.code ?? result.status})`);
  }
  return result.stdout;
}

export function outputOutsideRepository(directory, root, gitDirectory) {
  if (!isAbsolute(directory)) throw new Error("evidence directory must be absolute");
  // Windows can return the same directory through its 8.3 alias and its long path.
  const output = realpathSync.native(directory);
  if (!statSync(output).isDirectory()) throw new Error("evidence path must be a directory");
  for (const protectedPath of [root, gitDirectory]) {
    const path = relative(realpathSync.native(protectedPath), output);
    if (path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`))) {
      throw new Error("evidence directory must be outside the checkout and Git directory");
    }
  }
  return output;
}

function repositoryUrl(raw) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(url.pathname)
  ) {
    throw new Error("evidence mode requires a credential-free HTTPS origin URL");
  }
  return url.href;
}

function sourceArchive(git, commit) {
  const entries = utf8
    .decode(git(["ls-tree", "-rtz", "--full-tree", commit]))
    .split("\0")
    .filter(Boolean);
  const paths = [];
  let dockerfileFound = false;
  let dockerignore = null;
  for (const entry of entries) {
    const separator = entry.indexOf("\t");
    const [mode, , object] = entry.slice(0, separator).split(" ");
    const path = entry.slice(separator + 1);
    const name = path.split("/").at(-1).toLowerCase();
    if (name === ".gitattributes" || mode === "160000" || mode === "120000") {
      throw new Error(
        "evidence mode does not support tracked Git attributes, submodules or symlinks",
      );
    }
    if (path.toLowerCase() === "dockerfile.dockerignore") {
      throw new Error("evidence mode does not support Dockerfile-specific ignore files");
    }
    if (path === "Dockerfile") dockerfileFound = mode === "100644" || mode === "100755";
    if (path === ".dockerignore") {
      if (mode !== "100644" && mode !== "100755") throw new Error(".dockerignore must be a file");
      dockerignore = git(["cat-file", "blob", object]);
    }
    paths.push(path);
  }
  if (!dockerfileFound) throw new Error("evidence mode requires a tracked regular root Dockerfile");
  const ignored = dockerignoreRules(dockerignore);
  const exclusions = paths.filter((path) => {
    const segments = path.split("/");
    // Protect dotenv paths even when the operator's ignore file omits them.
    const privateDotenv =
      segments.some((part) => /^\.env(?:\.|$)/i.test(part)) &&
      path !== ".env.example" &&
      path !== ".env.local.example";
    return privateDotenv || ignored(segments[0]);
  });
  if (exclusions.includes("Dockerfile") || exclusions.includes(".dockerignore")) {
    throw new Error("evidence mode requires Dockerfile and .dockerignore to remain in the archive");
  }
  return {
    archive: git([
      "archive",
      "--format=tar",
      commit,
      "--",
      ".",
      ...exclusions.map((path) => `:(exclude,literal)${path}`),
    ]),
    dockerignoreDigest: dockerignore === null ? null : digestOf(dockerignore),
  };
}

// Tar contexts can expose files to COPY even when they match an embedded .dockerignore.
// Apply the small grammar used by this repository before sending any bytes to Docker.
function dockerignoreRules(bytes) {
  const rules = [];
  for (const line of (bytes === null ? "" : utf8.decode(bytes)).split(/\r?\n/)) {
    const rule = line.trim();
    if (rule === "" || line.startsWith("#")) continue;
    const include = rule.startsWith("!");
    const name = include ? rule.slice(1) : rule;
    if (
      !/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*|\.[a-zA-Z0-9_-][a-zA-Z0-9._-]*)$/.test(name) &&
      name !== ".env.*"
    ) {
      throw new Error("unsupported .dockerignore rule in evidence mode");
    }
    rules.push({ name, include });
  }
  return (rootName) => {
    let ignored = false;
    for (const { name, include } of rules) {
      if (name === rootName || (name === ".env.*" && rootName.startsWith(".env.")))
        ignored = !include;
    }
    return ignored;
  };
}

export function publishEvidence(output, observationId, observation, writeEvidence = writeFileSync) {
  if (!/^[a-f0-9-]{36}$/.test(observationId)) throw new Error("invalid evidence publication ID");
  const bytes = Buffer.from(`${JSON.stringify(observation, null, 2)}\n`);
  if (bytes.length > maxEvidenceBytes) throw new Error("evidence exceeds size limit");
  const path = join(output, `${digestOf(bytes).replace(":", "-")}.json`);
  const staged = join(output, `.${observationId}.tmp`);
  const fd = openSync(staged, "wx", 0o600);
  try {
    try {
      writeEvidence(fd, bytes);
      if (fstatSync(fd).size !== bytes.length) throw new Error("incomplete evidence write");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // Same-volume hard link publishes the fully written file without replacing an existing record.
    linkSync(staged, path);
  } finally {
    try {
      unlinkSync(staged);
    } catch {
      // Publication is decided by linkSync. A cleanup error can only leave hidden staging.
    }
  }
  return path;
}

export function readEvidenceJson(path, expectedDigest) {
  if (typeof expectedDigest !== "string" || !imageId.test(expectedDigest)) {
    throw new Error("invalid expected evidence digest");
  }
  // Bound the bytes read even if the file grows. A FIFO must not hold up the observer.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  const buffer = Buffer.alloc(maxEvidenceBytes + 1);
  let length = 0;
  try {
    if (!fstatSync(fd).isFile()) throw new Error("evidence must be a regular file");
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length === buffer.length) throw new Error("evidence exceeds size limit");
  } finally {
    closeSync(fd);
  }
  const bytes = buffer.subarray(0, length);
  if (digestOf(bytes) !== expectedDigest) {
    throw Object.assign(new Error("evidence digest mismatch"), {
      code: "EVIDENCE_DIGEST_MISMATCH",
    });
  }
  const record = JSON.parse(utf8.decode(bytes));
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    throw new Error("evidence must be an object");
  }
  return record;
}

/** Check exact bytes against a digest retained through the operator's trusted evidence channel. */
export function readBuildObservation(path, expectedDigest) {
  const record = readEvidenceJson(path, expectedDigest);
  if (record.schemaVersion !== "build-observation-1.0.0")
    throw new Error("unsupported build evidence schema");
  return record;
}

export function buildWithEvidence(
  { tag, directory, cwd = process.cwd(), offline = false, retainContext, sourceCommit },
  run = execute,
  writeEvidence = writeFileSync,
) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(tag)) throw new Error("invalid image tag");
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_ATTR_NOSYSTEM: "1" };
  for (const name of [
    "GIT_ATTR_SOURCE",
    "GIT_LITERAL_PATHSPECS",
    "GIT_GLOB_PATHSPECS",
    "GIT_NOGLOB_PATHSPECS",
    "GIT_ICASE_PATHSPECS",
  ])
    delete env[name];
  const command = (name, args, options = {}) => run(name, args, { cwd, env, ...options });
  const gitText = (...args) => utf8.decode(command("git", args)).trim();
  const root = gitText("rev-parse", "--show-toplevel");
  const gitDirectory = gitText("rev-parse", "--path-format=absolute", "--git-common-dir");
  const output = outputOutsideRepository(directory, root, gitDirectory);
  if (existsSync(gitText("rev-parse", "--path-format=absolute", "--git-path", "info/attributes"))) {
    throw new Error("evidence mode does not support local Git info/attributes");
  }
  if (sourceCommit !== undefined && !gitId.test(sourceCommit))
    throw new Error("invalid source commit");
  const commit = gitText("rev-parse", "--verify", `${sourceCommit ?? "HEAD"}^{commit}`);
  if (!gitId.test(commit)) throw new Error("unexpected Git commit identity");
  const tree = gitText("rev-parse", "--verify", `${commit}^{tree}`);
  if (!gitId.test(tree)) throw new Error("unexpected Git tree identity");
  const repository = repositoryUrl(gitText("config", "--local", "--get", "remote.origin.url"));
  const gitVersion = gitText("--version");
  if (!/^git version [a-zA-Z0-9.+-]+$/.test(gitVersion)) throw new Error("unknown Git version");
  const buildId = digestOf(`${commit}:${tree}`).slice(7, 39);
  const attemptId = randomUUID();
  const temp = mkdtempSync(join(tmpdir(), "release-evidence-"));
  const noAttributes = join(temp, "attributes");
  const iidFile = join(temp, "iid");

  let buildFinished = false;
  try {
    writeFileSync(noAttributes, "", { flag: "wx" });
    const { archive, dockerignoreDigest } = sourceArchive(
      (args) =>
        command("git", ["-c", `core.attributesFile=${noAttributes}`, ...args], { cwd: root }),
      commit,
    );
    const archiveDigest = digestOf(archive);
    const dockerText = (...args) => utf8.decode(command("docker", args)).trim();
    const context = dockerText("context", "show");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(context))
      throw new Error("unsupported Docker context name");
    const endpoint = () =>
      dockerText("context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}");
    const localEndpoint = endpoint();
    if (!/^(?:unix:\/\/\/[^\r\n]+|npipe:\/\/\/\/\.\/pipe\/[a-zA-Z0-9_.-]+)$/.test(localEndpoint)) {
      throw new Error("evidence mode requires a local Docker socket or named pipe");
    }
    const docker = (...args) => dockerText("--context", context, ...args);
    const engineId = () => docker("info", "--format", "{{.ID}}");
    const engine = engineId();
    if (!/^[a-zA-Z0-9:-]{12,128}$/.test(engine)) throw new Error("missing Docker engine identity");
    const builder = docker("buildx", "inspect", context);
    const drivers = [...builder.matchAll(/^Driver:\s+(\S+)$/gm)].map((m) => m[1]);
    const endpoints = [...builder.matchAll(/^Endpoint:\s+(\S+)$/gm)].map((m) => m[1]);
    if (
      drivers.join() !== "docker" ||
      endpoints.length !== 1 ||
      ![context, localEndpoint].includes(endpoints[0])
    ) {
      throw new Error("evidence mode requires the context's single-node Docker driver");
    }
    const [client, server] = docker(
      "version",
      "--format",
      "{{.Client.Version}} {{.Server.Version}}",
    ).split(" ");
    const buildx = docker("buildx", "version").match(/^github\.com\/docker\/buildx (\S+)/)?.[1];
    if (![client, server, buildx].every((value) => value && dockerVersion.test(value))) {
      throw new Error("unknown Docker tool version");
    }

    retainContext?.(archive, archiveDigest);
    // The digest covers the same Buffer passed to stdin. No text conversion or archive reopening.
    command(
      "docker",
      [
        "--context",
        context,
        "buildx",
        "build",
        "--builder",
        context,
        "--load",
        "--provenance=false",
        ...(offline ? ["--network", "none", "--pull=false"] : []),
        "--iidfile",
        iidFile,
        "--build-arg",
        `D5_BUILD_GIT_SHA=${commit}`,
        "--build-arg",
        `D5_BUILD_ID=${buildId}`,
        "--tag",
        tag,
        "-",
      ],
      { input: archive },
    );
    buildFinished = true;

    const iid = readFileSync(iidFile, "utf8").trim();
    if (!imageId.test(iid)) throw new Error("malformed Docker IID");
    const [id, os, arch, revision, version] = JSON.parse(
      docker("image", "inspect", iid, "--format", `[${imageFields.join(",")}]`),
    );
    if (id !== iid)
      throw new Error("Docker IID did not resolve to the exact engine-local image ID");
    if (![os, arch].every((value) => typeof value === "string" && /^[a-z0-9_]+$/.test(value)))
      throw new Error("missing image platform");
    if (revision !== commit || version !== buildId)
      throw new Error("image labels disagree with build inputs");
    if (endpoint() !== localEndpoint || engineId() !== engine)
      throw new Error("Docker engine changed during observation");

    const observation = {
      schemaVersion: "build-observation-1.0.0",
      authority: "operator_observation",
      state: "observed",
      attemptId,
      observedAt: new Date().toISOString(),
      source: { repository, commit, tree },
      context: {
        kind: "git_archive_tar_stdin",
        digest: archiveDigest,
        byteLength: archive.length,
        dockerignoreDigest,
      },
      tools: { git: gitVersion, dockerClient: client, dockerServer: server, buildx },
      engine: { id: engine, context },
      buildId,
      tag,
      result: { kind: "docker_build_iid", id: iid },
      artifact: { kind: "docker_engine_image_id", id, platform: `${os}/${arch}` },
      labels: { state: "consistent", revision, buildId: version },
      registryManifest: { state: "unavailable", reason: "not_observed" },
    };
    return { observation, path: publishEvidence(output, attemptId, observation, writeEvidence) };
  } catch (error) {
    if (buildFinished)
      throw new Error(`Docker build succeeded but evidence failed: ${error.message}`);
    throw error;
  } finally {
    for (const path of [noAttributes, iidFile]) if (existsSync(path)) unlinkSync(path);
    rmdirSync(temp);
  }
}
