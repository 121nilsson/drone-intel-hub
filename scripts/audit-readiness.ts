#!/usr/bin/env node
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { digest, maxEvidenceBytes } from "../src/entities/provenance/contract.ts";
import {
  assessAuditReadiness,
  type AuditReadinessReport,
} from "../src/entities/provenance/readiness-assessment.ts";
import { locator, type LocalRead } from "../src/entities/provenance/readiness-contract.ts";

const usage =
  "Usage: node scripts/audit-readiness.ts --input-dir ABSOLUTE_LOCAL_DIRECTORY --manifest-digest sha256:HEX [--json]\n";

function localDirectory(path: string) {
  if (
    !isAbsolute(path) ||
    /^[\\/]{2}/.test(path) ||
    (process.platform === "win32" && !/^[a-zA-Z]:[\\/]/.test(path)) ||
    path.split(/[\\/]/).some((part) => part === "." || part === "..")
  )
    return null;
  try {
    const real = realpathSync.native(path);
    return relative(resolve(path), real) === "" && lstatSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

function readFile(root: string, expected: string): LocalRead {
  const name = locator(expected);
  const local = join(root, name);
  try {
    const identity = lstatSync(local);
    if (identity.isSymbolicLink()) return { readError: "unsafe_path" };
    if (!identity.isFile()) return { readError: "not_regular" };
    const physical = realpathSync.native(local);
    if (relative(root, dirname(physical)) !== "" || relative(local, physical) !== "")
      return { readError: "unsafe_path" };
    const fd = openSync(
      local,
      constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const file = fstatSync(fd);
      if (!file.isFile()) return { readError: "not_regular" };
      if (identity.dev !== file.dev || identity.ino !== file.ino)
        return { readError: "unsafe_path" };
      if (file.size > maxEvidenceBytes) return { readError: "too_large" };
      const bytes = Buffer.alloc(maxEvidenceBytes + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, null);
        if (!count) break;
        length += count;
      }
      return length > maxEvidenceBytes
        ? { readError: "too_large" }
        : { bytes: bytes.subarray(0, length) };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    return {
      readError: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable",
    };
  }
}

function render(report: AuditReadinessReport) {
  const lines = [
    `Readiness ${report.schemaVersion} ${report.readiness}`,
    `Manifest ${report.manifest.file} expected ${report.evaluationReference} actual ${report.manifest.actualDigest ?? "unavailable"} ${report.manifest.disposition}`,
    ...report.reasons.map((reason) => `  ${reason}`),
  ];
  if ("checks" in report && report.checks) {
    const { scope } = report;
    lines.push(
      `Scope ${report.mode}, capture ${scope.captureId}, epoch ${scope.epochId}, dataset ${scope.datasetId} (${scope.datasetBinding})`,
      `  Engine ${scope.engineId} container ${scope.containerId} image ${scope.imageId} generation ${scope.generationId}`,
      `  Enrolled ${scope.enrolledAt}, evaluated through ${scope.asOf}, retained coverage ${report.retainedCoverage}`,
      `  Required predicates ${report.coverage.corroborated}/${report.coverage.required} corroborated`,
      `  Disposable real Docker ${report.integrations.disposableRealDocker}, disposable real database ${report.integrations.disposableRealDatabase}, rollback/restore/cleanup ${report.integrations.rollbackRestoreCleanup}`,
      "",
      "Inputs",
    );
    for (const file of [...report.policyFiles, ...report.evidence]) {
      lines.push(
        `  ${file.kind} ${file.file} expected ${file.expectedDigest} actual ${file.actualDigest ?? "unavailable"} ${file.schemaVersion ?? "unknown_schema"} ${file.disposition}${"source" in file ? ` (${file.source})` : ""}`,
      );
    }
    for (const pin of report.omittedActivePins)
      lines.push(`  ${pin.kind} ${locator(pin.digest)} missing active pin ${pin.digest}`);
    lines.push("", "Predicates");
    for (const item of report.checks) {
      lines.push(
        `  ${item.predicate} [${item.requirement}/${item.authority}] ${item.subject} ${item.state} (${item.reasons.join(", ")})`,
      );
      if (item.evidence.length) lines.push(`    Evidence ${item.evidence.join(", ")}`);
    }
    lines.push(
      "",
      "Use the JSON report for policy versions, build tools and observation revisions.",
    );
  }
  return `${lines.join("\n")}\n`;
}

function main(args: string[]) {
  if (args.length === 1 && args[0] === "--help") {
    process.stdout.write(usage);
    return 0;
  }
  const [dirFlag, directory, digestFlag, expected, json] = args;
  if (
    dirFlag !== "--input-dir" ||
    !directory ||
    digestFlag !== "--manifest-digest" ||
    !digest.safeParse(expected).success ||
    (args.length !== 4 && !(args.length === 5 && json === "--json"))
  ) {
    process.stderr.write(usage);
    return 1;
  }
  const root = localDirectory(directory);
  if (!root) {
    process.stderr.write("Invalid or unavailable local audit input directory.\n");
    return 1;
  }
  const report = assessAuditReadiness(expected!, (hash) => readFile(root, hash));
  process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : render(report));
  return report.readiness === "ready_for_separately_authorized_trial" ? 0 : 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch {
  process.stderr.write("Offline audit failed before a report was produced.\n");
  process.exitCode = 1;
}
