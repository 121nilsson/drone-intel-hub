#!/usr/bin/env node
/**
 * Baseline-diff green gate for drone-intel-hub.
 *
 * The problem this solves: "run the tests and make sure everything passes" is only meaningful
 * against a known starting point. A repo can carry a pre-existing failure, and without a baseline
 * you cannot tell the one you introduced from the one that was already there - so you either
 * wave through a real regression or refuse to finish.
 *
 * So: snapshot before you edit, compare after. Only findings that are NEW block the run.
 *
 *   node scripts/green-check.mjs --save     # before starting work; records the starting state
 *   node scripts/green-check.mjs            # after finishing; exits 1 if you regressed
 *   node scripts/green-check.mjs --clear    # drop the baseline
 *   node scripts/green-check.mjs --no-cache # ignore the tsc, eslint and prettier caches
 *
 * tsc, eslint and prettier run at the same time, then vitest on its own: run beside them on a
 * small machine, tests that wait on a timer failed for want of CPU. tsc, eslint and prettier keep
 * caches in .cache/green under the checkout (each worktree its own), so a second run re-checks only what changed; vitest
 * always runs in full, since a change can break a test that imports it from anywhere.
 *
 * With no baseline saved, the gate falls back to "no errors at all", which is what this repo
 * currently satisfies. The baseline file is deliberately gitignored: a committed one goes stale
 * as the codebase moves and turns into diff noise nobody reads.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, relative } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const BASELINE_FILE = resolve(ROOT, ".greencheck-baseline.json");
const NPX = process.platform === "win32" ? "npx.cmd" : "npx";
const isWindows = process.platform === "win32";

/**
 * Findings are keyed WITHOUT line and column numbers.
 *
 * Inserting an import at the top of a file shifts every diagnostic below it, which would make
 * every touched file look like it had a dozen new findings. Rule and message are what actually
 * identify a problem; position is incidental.
 */
const key = (...parts) => parts.filter(Boolean).join(" :: ");

function run(args) {
  return new Promise((done, fail) => {
    const child = spawn(NPX, args, { cwd: ROOT, shell: isWindows });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", fail);
    child.on("close", (status) => {
      // Some tools colour their output when the environment asks for it (FORCE_COLOR), even when
      // stdout is a pipe. An ANSI-wrapped `[warn]` line does not match the format check's regex,
      // and a whole failing prettier pass silently reads as zero findings - which is how this gate
      // came to report a clean format check on a tree with six unformatted files. Strip colour.
      const out = `${stdout}\n${stderr}`.replace(/\u001b\[[0-9;]*m/g, "");
      done({ code: status ?? 1, out });
    });
  });
}

const useCache = !process.argv.includes("--no-cache");
// In the checkout, not node_modules: agent worktrees link node_modules to the main checkout, and
// two runs writing one cache at once can leave it unreadable.
const CACHE = ".cache/green";

/**
 * A tool that exits non-zero with nothing the parser recognises - a crash, an unreadable cache,
 * a config error - is a finding of its own. Without this, "0 findings" read as green.
 */
const silentFailure = (name, code, findings) =>
  code !== 0 && findings.length === 0
    ? [key(name, `exited ${code} with no readable findings`)]
    : [];

/**
 * ESLint's cache keys on the config object, not on the code of the repo's own rules
 * (eslint-rules/). Naming the cache after a hash of that code and the config makes a changed rule
 * start from an empty cache instead of trusting results the old rule produced.
 */
function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));
}

function eslintCacheName() {
  const h = createHash("sha256");
  const inputs = ["eslint.config.js", "package-lock.json", ".prettierrc"].map((f) => join(ROOT, f));
  for (const f of [...inputs, ...filesUnder(join(ROOT, "eslint-rules"))])
    if (existsSync(f) && statSync(f).isFile()) h.update(readFileSync(f));
  const name = `eslint-${h.digest("hex").slice(0, 12)}`;
  // Caches of earlier rule or config versions are never read again.
  const dir = join(ROOT, CACHE);
  if (existsSync(dir))
    for (const f of readdirSync(dir))
      if (f.startsWith("eslint-") && f !== name) rmSync(join(dir, f), { force: true });
  return `${CACHE}/${name}`;
}

const cached = (args, extra) => (useCache ? [...args, ...extra()] : args);

/** Every finding blocks: tsc, eslint (warnings included), prettier and vitest are all at zero. */
const CHECKS = [
  {
    name: "tsc",
    label: "type check",
    args: cached(["tsc", "--noEmit"], () => [
      "--incremental",
      "--tsBuildInfoFile",
      `${CACHE}/tsc.tsbuildinfo`,
    ]),
    /** @returns {{findings: string[], blocking: boolean}} */
    collect({ code, out }) {
      const findings = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /error TS\d+:/.test(l))
        .map((l) => key(l.replace(/\(\d+,\d+\)/, "")));
      findings.push(...silentFailure("tsc", code, findings));
      return { findings, blocking: code !== 0 || findings.length > 0 };
    },
  },
  {
    name: "eslint",
    label: "lint",
    args: cached(["eslint", ".", "-f", "json"], () => [
      "--cache",
      "--cache-strategy",
      "content",
      "--cache-location",
      eslintCacheName(),
    ]),
    collect({ code, out }) {
      let results = [];
      try {
        // npm prints its own warnings on stderr, after the JSON: parse only the array itself.
        results = JSON.parse(out.slice(out.indexOf("["), out.lastIndexOf("]") + 1));
      } catch {
        return { findings: [key("eslint produced no parseable JSON")], blocking: true };
      }
      const findings = [];
      let blocking = code !== 0;
      for (const file of results) {
        const rel = relative(ROOT, file.filePath ?? "");
        for (const m of file.messages ?? []) {
          findings.push(key(rel, m.severity === 2 ? "error" : "warning", m.ruleId, m.message));
          // A warning blocks too: the tree is clean, so any warning is one somebody just added.
          blocking = true;
        }
      }
      findings.push(...silentFailure("eslint", code, findings));
      return { findings, blocking };
    },
  },
  {
    name: "prettier",
    label: "format",
    args: cached(["prettier", "--check", "."], () => [
      "--cache",
      "--cache-strategy",
      "content",
      "--cache-location",
      `${CACHE}/prettier`,
    ]),
    collect({ code, out }) {
      const findings = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        // [warn]: a file that is not formatted. [error]: a file or cache prettier could not read.
        .filter((l) => /^\[(?:warn|error)\]/.test(l))
        .map((l) => key(l.replace(/^\[(?:warn|error)\]\s*/, "")));
      findings.push(...silentFailure("prettier", code, findings));
      return { findings, blocking: code !== 0 || findings.length > 0 };
    },
  },
  {
    name: "vitest",
    label: "tests",
    // No --reporter flag: `basic` was removed in Vitest 3, and a pinned reporter name would make
    // this script break on a vitest upgrade. The default output is parsed instead.
    args: ["vitest", "run"],
    collect({ code, out }) {
      const findings = [];
      // " FAIL  src/test/foo.test.ts > some test name" - the file, so a newly broken file is
      // visible even when the individual test name also changed.
      for (const m of out.matchAll(/FAIL\s+(src[^\s>]*\.test\.tsx?)(?:\s*>\s*(.+))?/g)) {
        findings.push(key("failing", m[1], (m[2] ?? "").trim()));
      }
      findings.push(...silentFailure("vitest", code, findings));
      return { findings, blocking: code !== 0 || findings.length > 0 };
    },
  },
];

// ---------------------------------------------------------------- CLI flags

if (process.argv.includes("--clear")) {
  if (existsSync(BASELINE_FILE)) rmSync(BASELINE_FILE);
  console.log("green-check: baseline cleared.");
  process.exit(0);
}

const save = process.argv.includes("--save");

const baseline =
  !save && existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, "utf8")) : {};
const hasBaseline = !save && existsSync(BASELINE_FILE);

const current = {};
const failed = [];

const started = Date.now();
const runCheck = async (check) => {
  const result = check.collect(await run(check.args));
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`green-check: ${check.label} ... ${result.findings.length} finding(s) at ${secs}s`);
  return result;
};
const staticChecks = CHECKS.filter((c) => c.name !== "vitest");
console.log(`green-check: ${staticChecks.map((c) => c.label).join(", ")} at the same time ...`);
const results = new Map();
const staticResults = await Promise.all(staticChecks.map(runCheck));
staticChecks.forEach((c, i) => results.set(c.name, staticResults[i]));
results.set("vitest", await runCheck(CHECKS.find((c) => c.name === "vitest")));

for (const check of CHECKS) {
  const result = results.get(check.name);
  current[check.name] = result.findings;

  const before = baseline[check.name] ?? [];
  const added = result.findings.filter((f) => !before.includes(f));
  const fixed = before.filter((f) => !result.findings.includes(f));

  // Only NEW findings block. Without a baseline, "new" is everything, which is the strict
  // reading - correct for a repo that currently passes everything.
  const blockers = hasBaseline ? added : result.blocking ? result.findings : [];
  if (blockers.length > 0) failed.push({ check, blockers, fixed });
  if (!hasBaseline && !result.blocking && result.findings.length > 0) {
    console.log(`  ${result.findings.length} non-blocking finding(s) (no baseline saved)`);
  }
}

// ---------------------------------------------------------------- Report

if (save) {
  writeFileSync(BASELINE_FILE, JSON.stringify(current, null, 2));
  const total = Object.values(current).reduce((n, f) => n + f.length, 0);
  console.log(
    `\nBaseline saved to .greencheck-baseline.json (${total} existing finding(s) tolerated).`,
  );
  process.exit(0);
}

console.log("");
if (failed.length === 0) {
  console.log(
    hasBaseline
      ? "green-check: GREEN - no new findings vs the baseline."
      : "green-check: GREEN - no blocking findings.",
  );
  for (const c of CHECKS) {
    const n = current[c.name].length;
    if (n > 0) console.log(`  ${n} pre-existing ${c.name} finding(s) tolerated`);
  }
  process.exit(0);
}

console.log("green-check: RED - you introduced:\n");
for (const { check, blockers, fixed } of failed) {
  console.log(`  ${check.name}:`);
  for (const b of blockers) console.log(`    + ${b}`);
  for (const f of fixed) console.log(`    - ${f}  (fixed)`);
  console.log("");
}
process.exit(1);
