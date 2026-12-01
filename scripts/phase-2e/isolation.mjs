import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { digest, fixtureNames, stopUnless, uuid } from "./contract.ts";
export { digest, scenario, stopUnless, uuid } from "./contract.ts";

export const ownerLabel = "io.drone-intel-hub.phase2e.run";
export const projectLabel = "com.docker.compose.project";
export const serviceLabel = "com.docker.compose.service";
export const fullId = z.string().regex(/^[0-9a-f]{64}$/);
const token = z.string().regex(/^[a-f0-9]{32}$/);
const time = z.string().datetime({ precision: 3 });
export const sha = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");

const enrollment = z
  .object({
    schemaVersion: z.literal("phase-2e-isolation-1.0.0"),
    purpose: z.literal("new_disposable_vm_engine_and_database"),
    runId: uuid,
    datasetId: uuid,
    epochId: uuid,
    scenario: digest,
    isolation: z
      .object({
        vmDedicated: z.literal(true),
        engineNew: z.literal(true),
        datasetEmptyAtProvisioning: z.literal(true),
        externalNetworkBlocked: z.literal(true),
      })
      .strict(),
    vm: z.object({ machineId: token, productUuid: z.string().uuid() }).strict(),
    issuedAt: time,
    expiresAt: time,
    docker: z
      .object({
        engineId: z.string().regex(/^[A-Za-z0-9:-]{12,128}$/),
        networkId: fullId,
        databaseContainerId: fullId,
        databaseImage: digest,
        nodeImage: digest,
        volumeCreatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/),
      })
      .strict(),
    database: z
      .object({
        clusterId: z.string().regex(/^[1-9][0-9]{15,19}$/),
        ip: z
          .string()
          .ip({ version: "v4" })
          .regex(/^172\.(1[6-9]|2[0-9]|3[01])\./),
        certificate: digest,
        ca: digest,
        version: z.literal("18.6"),
        observerRole: z.literal("phase2e_observer"),
        writerRole: z.literal("phase2e_writer"),
        tls: z.literal("verify-full"),
      })
      .strict(),
  })
  .strict();

export function identity(runId) {
  const { project, database, host } = fixtureNames(runId);
  return {
    project,
    context: project,
    root: "/run/user/" + process.getuid?.() + "/" + project,
    network: project + "-net",
    volume: project + "-pg",
    databaseContainer: project + "-db",
    database,
    host,
  };
}

export function verifyEnrollment(bytes, expected, host, now) {
  stopUnless(
    digest.safeParse(expected).success && sha(bytes) === expected,
    "proof_digest_mismatch",
  );
  const proof = enrollment.parse(JSON.parse(bytes.toString("utf8")));
  const begins = Date.parse(proof.issuedAt);
  const ends = Date.parse(proof.expiresAt);
  stopUnless(
    begins <= now &&
      now < ends &&
      ends - begins <= 24 * 60 * 60 * 1000 &&
      new Set([proof.runId, proof.datasetId, proof.epochId]).size === 3,
    "proof_window_or_scope_invalid",
  );
  stopUnless(
    host.platform === "linux" &&
      Number.isInteger(host.uid) &&
      host.uid > 0 &&
      proof.vm.machineId === host.machineId &&
      proof.vm.productUuid.toLowerCase() === host.productUuid.toLowerCase(),
    "disposable_vm_identity_mismatch",
  );
  return proof;
}

export function checkAmbient(env) {
  stopUnless(
    !Object.entries(env).some(
      ([key, value]) =>
        value &&
        /^(?:DOCKER_|BUILDX_|BUILDKIT_|COMPOSE_|GIT_|PG|DATABASE_URL$|DISPATCH_|NODE_OPTIONS$|NODE_EXTRA_CA_CERTS$|NODE_TLS_REJECT_UNAUTHORIZED$|HTTPS?_PROXY$|ALL_PROXY$|ESBUILD_BINARY_PATH$|LD_|OPENSSL_CONF$)/i.test(
          key,
        ),
    ),
    "ambient_target_or_override_present",
  );
}

export function boundedFile(path, limit, check = () => true) {
  const descriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = fstatSync(descriptor);
    stopUnless(stat.isFile() && stat.size <= limit && check(stat), "unsafe_input_file");
    const buffer = Buffer.alloc(limit + 1);
    let read = 0;
    while (read < buffer.length) {
      const size = readSync(descriptor, buffer, read, buffer.length - read, null);
      if (!size) break;
      read += size;
    }
    stopUnless(read <= limit, "input_limit_exceeded");
    return buffer.subarray(0, read);
  } finally {
    closeSync(descriptor);
  }
}

export function localPath(path, type, uid) {
  stopUnless(
    typeof path === "string" &&
      isAbsolute(path) &&
      resolve(path) === path &&
      realpathSync.native(path) === path,
    "noncanonical_local_path",
  );
  const stat = lstatSync(path);
  const correctType = type === "directory" ? stat.isDirectory() : stat.isFile();
  stopUnless(correctType && stat.uid === uid && (stat.mode & 0o077) === 0, "private_path_required");
  return path;
}

export function separatePaths(paths) {
  for (const [i, path] of paths.entries()) {
    for (const other of paths.slice(i + 1)) {
      const inside = (a, b) => {
        const rel = relative(a, b);
        return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
      };
      stopUnless(!inside(path, other) && !inside(other, path), "custody_paths_overlap");
    }
  }
}

export function openEnrollment(proofPath, pin, env) {
  stopUnless(process.platform === "linux" && process.getuid() > 0, "requires_disposable_linux_vm");
  checkAmbient(env);
  stopUnless(digest.safeParse(pin).success, "independent_proof_pin_required");
  const uid = process.getuid();
  localPath(dirname(proofPath), "directory", uid);
  localPath(proofPath, "file", uid);
  const readId = (path) => boundedFile(path, 256).toString().trim();
  return verifyEnrollment(
    boundedFile(proofPath, 8192, (stat) => stat.uid === uid && (stat.mode & 0o077) === 0),
    pin,
    {
      platform: process.platform,
      uid,
      machineId: readId("/etc/machine-id"),
      productUuid: boundedFile(
        "/etc/phase2e-vm-id",
        256,
        (stat) => stat.uid === 0 && (stat.mode & 0o022) === 0,
      )
        .toString()
        .trim(),
    },
    Date.now(),
  );
}

export function assertObserverUrl(raw, proof, names) {
  const expected = new URL(
    "postgresql://" + proof.database.observerRole + "@" + names.host + ":5432/" + names.database,
  );
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("observer_target_mismatch");
  }
  stopUnless(
    typeof raw === "string" &&
      raw.length <= 512 &&
      /^[a-z0-9:/@._-]+$/.test(raw) &&
      parsed.protocol === expected.protocol &&
      parsed.hostname === expected.hostname &&
      parsed.port === expected.port &&
      parsed.pathname === expected.pathname &&
      parsed.username === expected.username &&
      /^[a-f0-9]{64}$/.test(parsed.password) &&
      !parsed.search &&
      !parsed.hash,
    "observer_target_mismatch",
  );
  return parsed.password;
}

export function controlledRun(
  command,
  args,
  { env, input, cwd, timeout = 10_000, limit = 2 ** 21 },
) {
  const result = spawnSync(command, args, {
    env,
    input,
    cwd,
    timeout,
    maxBuffer: limit,
    shell: false,
  });
  stopUnless(!result.error, "command_timeout_or_output_limit");
  return result;
}

export function pinnedEndpoint(names) {
  return "unix://" + names.root + "/engine.sock";
}

export function socketIdentity(names, uid) {
  localPath(names.root, "directory", uid);
  const path = names.root + "/engine.sock";
  const stat = lstatSync(path);
  stopUnless(
    stat.isSocket() && stat.uid === 0 && realpathSync.native(path) === path,
    "private_engine_socket_required",
  );
  return [stat.dev, stat.ino];
}

export async function withMutationLock(names, work) {
  const root = localPath(names.root, "directory", process.getuid());
  const path = root + "/mutation.lock";
  const fd = openSync(path, "wx", 0o600);
  const opened = fstatSync(fd);
  try {
    return await work();
  } finally {
    closeSync(fd);
    const observed = lstatSync(path);
    stopUnless(
      observed.isFile() &&
        observed.dev === opened.dev &&
        observed.ino === opened.ino &&
        realpathSync.native(root) === root,
      "mutation_lock_ownership_changed",
    );
    unlinkSync(path);
  }
}
