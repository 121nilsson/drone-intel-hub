// Docker's healthcheck for the app container (docker-compose.yml). Docker only reports a container
// as unhealthy; `restart: unless-stopped` acts only when the process exits. So a server that hangs
// (an event loop that never comes back, a request that never answers) used to stay hung without an
// alert or a restart. This script closes that: after MISSES_TO_RESTART checks in a row that get no
// answer at all, it kills the server process, the container exits and Docker starts it again.
//
// Only a missing answer counts. A 503 from /health (the database is down) is an answer: the process
// is alive and restarting it would not bring the database back, so it is reported unhealthy and
// left running. A young process is never killed: migrations at start can hold every request.
//
// Needs `init: true` in compose, so the server is not PID 1 (the kernel ignores signals to PID 1
// that it installs no handler for, SIGKILL included).
//
// What this script prints goes to Docker's health record, which keeps five checks and is gone with the
// container. So a missed answer and the kill are also written to the server's own stderr, where
// `docker logs` shows them beside the job that held the server.

import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const MISSES_TO_RESTART = 3;
export const GRACE_MS = 5 * 60_000;
export const TIMEOUT_MS = 8_000;
const STATE = "/tmp/healthcheck-misses";
const SERVER_ENTRY = ".output/server/index.mjs";

/**
 * What to do after one check. Pure.
 * @param {{ answered: boolean, ok: boolean, misses: number, serverAgeMs: number | null }} s
 * @returns {{ exitCode: 0 | 1, misses: number, kill: boolean }}
 */
export function decide(s) {
  if (s.answered) return { exitCode: s.ok ? 0 : 1, misses: 0, kill: false };
  const misses = s.misses + 1;
  const old = s.serverAgeMs !== null && s.serverAgeMs >= GRACE_MS;
  if (misses >= MISSES_TO_RESTART && old) return { exitCode: 1, misses: 0, kill: true };
  return { exitCode: 1, misses, kill: false };
}

/** The server's pid and age, from /proc. Null when it cannot be found. */
function findServer() {
  const ticksPerSecond = 100; // USER_HZ on every Linux the image runs on
  const uptimeS = Number(fs.readFileSync("/proc/uptime", "utf8").split(" ")[0]);
  for (const name of fs.readdirSync("/proc")) {
    // PID 1 is the init process (`init: true`), whose command line names the server too.
    if (!/^\d+$/.test(name) || Number(name) === process.pid || name === "1") continue;
    let argv;
    try {
      argv = fs.readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0");
    } catch {
      continue;
    }
    // The node process itself, not a shell or a wrapper whose arguments mention the file.
    if (!/(^|\/)node$/.test(argv[0] ?? "") || !argv.some((a) => a.endsWith(SERVER_ENTRY))) continue;
    // Field 22 of /proc/<pid>/stat is the start time in ticks since boot; the name in field 2 can
    // hold spaces, so count from the closing parenthesis.
    const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const startS = Number(fields[19]) / ticksPerSecond;
    return { pid: Number(name), ageMs: Math.max(0, (uptimeS - startS) * 1000) };
  }
  return null;
}

/**
 * The line for the server's own log after a check without an answer. Pure.
 * @param {{ misses: number, kill: boolean }} d what `decide` said
 * @param {{ pid: number, ageMs: number }} server
 */
export function logLine(d, server) {
  if (d.kill)
    return `[healthcheck] no answer from /health ${MISSES_TO_RESTART} times in a row; killing the server (pid ${server.pid}) so Docker restarts it`;
  const young = server.ageMs < GRACE_MS ? ", too young to be restarted" : "";
  return `[healthcheck] no answer from /health (${d.misses} in a row, ${MISSES_TO_RESTART} restarts the server${young})`;
}

/** Best effort: a log that cannot be written must not stop the restart, nor hold it up. */
function writeToServerLog(pid, line) {
  try {
    const fd = fs.openSync(`/proc/${pid}/fd/2`, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    fs.writeSync(fd, `${line}\n`);
    fs.closeSync(fd);
  } catch (e) {
    console.error(`[healthcheck] could not write to the server's log: ${e?.message ?? e}`);
  }
}

async function main() {
  const port = process.env.PORT || "3010";
  let answered = false;
  let ok = false;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    answered = true;
    ok = res.ok;
    if (!ok) console.error(`[healthcheck] /health answered ${res.status}: ${await res.text()}`);
  } catch (e) {
    console.error(`[healthcheck] no answer from /health: ${e?.message ?? e}`);
  }
  let misses = 0;
  try {
    misses = Number(fs.readFileSync(STATE, "utf8")) || 0;
  } catch {
    // no misses recorded yet
  }
  const server = answered ? null : findServer();
  const d = decide({ answered, ok, misses, serverAgeMs: server?.ageMs ?? null });
  fs.writeFileSync(STATE, String(d.misses));
  if (server) {
    const line = logLine(d, server);
    writeToServerLog(server.pid, line);
    if (d.kill) {
      console.error(line);
      process.kill(server.pid, "SIGKILL");
    }
  }
  process.exit(d.exitCode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
