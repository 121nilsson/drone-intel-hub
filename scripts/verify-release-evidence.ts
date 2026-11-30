#!/usr/bin/env node
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { verifyReleaseEvidence } from "../src/entities/provenance/assessment.ts";
import { parseJsonBytes } from "../src/entities/provenance/admission.ts";
import {
  maxEvidenceBytes,
  sha256,
  type EvidenceInput,
  type EvidenceKind,
  type VerificationReportV1,
} from "../src/entities/provenance/contract.ts";

const usage = `Usage: node scripts/verify-release-evidence.ts --policy <file> [--json]
  [--build-evidence <file> [--build-digest sha256:<hex>]]
  [--deployment-evidence <file> [--deployment-digest sha256:<hex>]]
  Repeat evidence options for additional records. A digest must follow its evidence file.
`;
type FileRead =
  { bytes: Uint8Array } | { readError: Extract<EvidenceInput, { readError: string }>["readError"] };
type InputPath = { kind: EvidenceKind; path: string; expectedDigest?: string };

function readLocalFile(path: string): FileRead {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) return { readError: "not_regular" };
      const buffer = Buffer.alloc(maxEvidenceBytes + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = readSync(fd, buffer, length, buffer.length - length, null);
        if (count === 0) break;
        length += count;
      }
      if (length === buffer.length) return { readError: "too_large" };
      return { bytes: buffer.subarray(0, length) };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    return {
      readError: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable",
    };
  }
}

function options(args: string[]) {
  const paths: InputPath[] = [];
  let policyPath: string | undefined;
  let json = false;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "--json" && !json) {
      json = true;
      continue;
    }
    const value = args[++index];
    if (!value || value.startsWith("--")) return null;
    if (flag === "--policy" && policyPath === undefined) policyPath = value;
    else if (flag === "--build-evidence" || flag === "--deployment-evidence") {
      const kind = flag === "--build-evidence" ? "build" : "deployment";
      const input: InputPath = { kind, path: value };
      if (args[index + 1] === `--${kind}-digest`) {
        const expectedDigest = args[index + 2];
        if (!expectedDigest || expectedDigest.startsWith("--")) return null;
        input.expectedDigest = expectedDigest;
        index += 2;
      }
      paths.push(input);
    } else return null;
  }
  return policyPath ? { policyPath, paths, json } : null;
}

function render(report: VerificationReportV1, policyFileDigest: string) {
  const lines = [
    `Verifier ${report.verifier}`,
    `Policy ${report.policy ? `${report.policy.id} revision ${report.policy.revision} (${report.policy.digest})` : report.policyProblem}`,
    `Policy file ${policyFileDigest}`,
    "",
    "Evidence",
  ];
  for (const audit of report.evidence) {
    lines.push(
      `  ${audit.kind} ${audit.digest ?? "(no bytes)"} ${audit.state} [${audit.reasons.join(", ")}]`,
    );
    if (audit.expectedDigest && audit.expectedDigest !== audit.digest)
      lines.push(`    Expected ${audit.expectedDigest}`);
    for (const issue of audit.issues)
      lines.push(
        `    ${issue.containerId ?? audit.id ?? audit.kind} ${issue.state} [${issue.reason}]`,
      );
    for (const conflict of audit.conflicts ?? [])
      lines.push(
        `    Conflict ${conflict.reason} [${conflict.evidence.map(({ digest }) => digest).join(", ")}]`,
      );
  }
  lines.push("", "Assessments");
  if (report.assessments.length === 0) lines.push("  No supported subjects found.");
  for (const result of report.assessments) {
    const { subject, facts } = result;
    const name =
      subject.kind === "build_attempt"
        ? subject.attemptId
        : `${subject.observationId}/${subject.containerId}`;
    lines.push(`  ${name} ${result.predicate} ${result.state} [${result.reasons.join(", ")}]`);
    if (facts)
      lines.push(
        `    Engine ${facts.engineId} at ${facts.observedAt}${facts.artifact ? ` image ${facts.artifact.id}` : ""}${facts.generation ? ` generation ${facts.generation.id}` : ""}`,
      );
    for (const reference of result.admittedEvidence)
      lines.push(`    Admitted ${reference.kind} ${reference.id} ${reference.digest}`);
    for (const conflict of result.conflicts)
      lines.push(
        `    Conflict ${conflict.reason} [${conflict.evidence.map(({ digest }) => digest).join(", ")}]`,
      );
    lines.push(`    Limits ${result.limitations.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

function main(args: string[]) {
  if (args.length === 1 && args[0] === "--help") {
    process.stdout.write(usage);
    return 0;
  }
  const parsed = options(args);
  if (!parsed) {
    process.stderr.write(usage);
    return 1;
  }
  const policyFile = readLocalFile(parsed.policyPath);
  if ("readError" in policyFile) {
    process.stderr.write("Unable to read the policy file.\n");
    return 1;
  }
  let policy: unknown;
  try {
    policy = parseJsonBytes(policyFile.bytes);
  } catch {
    process.stderr.write("Invalid policy JSON.\n");
    return 1;
  }
  const policyFileDigest = sha256(policyFile.bytes);
  const evidence: EvidenceInput[] = parsed.paths.map(({ kind, path, expectedDigest }) => ({
    kind,
    ...(expectedDigest !== undefined && { expectedDigest }),
    ...readLocalFile(path),
  }));
  const report = verifyReleaseEvidence(evidence, policy);
  process.stdout.write(
    parsed.json
      ? `${JSON.stringify({ ...report, policyFileDigest }, null, 2)}\n`
      : render(report, policyFileDigest),
  );
  if (report.policyProblem) return 1;
  const incomplete =
    report.assessments.length === 0 ||
    report.assessments.some(
      ({ state, limitations }) =>
        state !== "corroborated" || limitations.includes("discovery_scope_incomplete"),
    ) ||
    report.evidence.some(
      ({ state, issues, conflicts, reasons }) =>
        state !== "admitted" ||
        issues.length > 0 ||
        (conflicts?.length ?? 0) > 0 ||
        reasons.some((reason) =>
          [
            "discovery_unavailable",
            "discovery_scope_incomplete",
            "no_matching_containers",
          ].includes(reason),
        ),
    );
  return incomplete ? 2 : 0;
}

process.exitCode = main(process.argv.slice(2));
