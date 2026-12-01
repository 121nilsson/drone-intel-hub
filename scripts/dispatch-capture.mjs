#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import {
  admitCaptureEvidence,
  assessDispatchCapture,
} from "../src/entities/dispatch/capture-assessment.ts";
import {
  dispatchCapturePolicy,
  receiptDataset,
} from "../src/entities/dispatch/capture-evidence.ts";
import { dispatchLookupId, dispatchSha256 } from "../src/entities/dispatch/capture-projection.ts";
import {
  maxDispatchLogBytes,
  retainDispatchExcerpt,
} from "../src/entities/dispatch/capture-retention.ts";
import { assessClaimLineage } from "../src/entities/dispatch/lineage-assessment.ts";
import { lineageSelector } from "../src/entities/dispatch/lineage-observation.ts";
import { parseJsonBytes } from "../src/entities/provenance/admission.ts";
import { maxEvidenceBytes } from "../src/entities/provenance/contract.ts";
import { outputOutsideRepository, publishEvidence } from "./lib/release-evidence.mjs";

const usage = `Usage (Node.js 24):
  dispatch-capture.mjs retain --log FILE --engine-id ID --container-id FULL_ID --output ABS_DIR
  dispatch-capture.mjs observe --policy FILE --receipt FILE --selector PRIVATE_FILE --output ABS_DIR
  dispatch-capture.mjs verify --capture-id ID --policy FILE [--receipt FILE]... [--row FILE]...
    [--release-policy FILE [--build FILE]... [--deployment FILE]...]
  dispatch-capture.mjs observe-lineage --policy FILE --receipt FILE --row FILE
    [--row FILE]... --selector PRIVATE_FILE --output ABS_DIR
  dispatch-capture.mjs verify-lineage --capture-id ID [--policy FILE] [--lineage-policy FILE]
    [--receipt FILE]... [--row FILE]... [--lineage FILE]...
`;

const layouts = {
  retain: { required: ["log", "engine-id", "container-id", "output"], optional: [], repeat: [] },
  observe: { required: ["policy", "receipt", "selector", "output"], optional: [], repeat: [] },
  verify: {
    required: ["capture-id", "policy"],
    optional: ["release-policy"],
    repeat: ["receipt", "row", "build", "deployment"],
  },
  "observe-lineage": {
    required: ["policy", "receipt", "selector", "output"],
    optional: [],
    repeat: ["row"],
  },
  "verify-lineage": {
    required: ["capture-id"],
    optional: ["policy", "lineage-policy"],
    repeat: ["receipt", "row", "lineage"],
  },
};

function options(command, args) {
  const layout = Object.hasOwn(layouts, command) && layouts[command];
  if (!layout || args.length > 256) throw new Error("invalid arguments");
  const opts = new Map(layout.repeat.map((flag) => [flag, []]));
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i].slice(2);
    const value = args[i + 1];
    if (!args[i].startsWith("--") || !value || value.startsWith("--"))
      throw new Error("invalid arguments");
    if (layout.repeat.includes(flag)) opts.get(flag).push(value);
    else if (!opts.has(flag) && [...layout.required, ...layout.optional].includes(flag))
      opts.set(flag, value);
    else throw new Error("invalid arguments");
  }
  if (layout.required.some((flag) => !opts.has(flag))) throw new Error("invalid arguments");
  return opts;
}

function readLocal(path, limit = maxEvidenceBytes) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw Object.assign(new Error(), { code: "NOT_REGULAR" });
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null);
      if (!read) break;
      length += read;
    }
    if (length === bytes.length) throw Object.assign(new Error(), { code: "TOO_LARGE" });
    return bytes.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

function evidenceInput(kind, path) {
  const locator = /^sha256-([a-f0-9]{64})\.json$/.exec(basename(path));
  const expected = locator ? { expectedDigest: `sha256:${locator[1]}` } : {};
  try {
    return {
      kind,
      bytes: readLocal(path),
      ...expected,
    };
  } catch (error) {
    const readError =
      {
        ENOENT: "missing",
        NOT_REGULAR: "not_regular",
        TOO_LARGE: "too_large",
      }[error.code] ?? "unreadable";
    return {
      kind,
      ...expected,
      readError:
        ["receipt", "row"].includes(kind) && ["not_regular", "too_large"].includes(readError)
          ? "invalid_file"
          : readError,
    };
  }
}

function outputDirectory(path) {
  const root = resolve(import.meta.dirname, "..");
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete env[key];
  const gitDirectory = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: "pipe",
      windowsHide: true,
    },
  ).replace(/\r?\n$/, "");
  return outputOutsideRepository(path, root, gitDirectory);
}

function publish(directory, record) {
  const path = publishEvidence(directory, randomUUID(), record);
  return { file: basename(path), digest: basename(path, ".json").replace("sha256-", "sha256:") };
}

async function observeLineage(opts, policy) {
  const output = outputDirectory(opts.get("output"));
  const receiptInput = evidenceInput("receipt", opts.get("receipt"));
  const admitted = admitCaptureEvidence(receiptInput, policy);
  if (!admitted.receipt) return { error: "receipt_not_admitted", reason: admitted.reason };
  const capture = assessDispatchCapture(
    admitted.receipt.event.captureId,
    [receiptInput, ...opts.get("row").map((path) => evidenceInput("row", path))],
    policy,
  );
  const { capture_row_observed, capture_projection_match } = capture.predicates;
  if (
    capture_row_observed.state !== "corroborated" ||
    capture_projection_match.state !== "corroborated"
  )
    return { error: "independent_capture_row_not_corroborated" };
  const selector = lineageSelector.parse(
    parseJsonBytes(readLocal(opts.get("selector"), 32 * 1024)),
  );
  const url = process.env["DISPATCH_OBSERVER_DATABASE_URL"];
  if (!url) return { error: "observer_database_url_missing" };
  const { connectDispatchObserver } =
    await import("../src/shared/infra/postgres/dispatch-capture-observer.server.ts");
  const { observeClaimLineage } =
    await import("../src/shared/infra/postgres/claim-lineage-observer.server.ts");
  const db = connectDispatchObserver(receiptDataset(policy, admitted.receipt), url);
  try {
    const record = await observeClaimLineage(db, {
      profile: receiptDataset(policy, admitted.receipt),
      receipt: admitted.receipt,
      receiptDigest: admitted.digest,
      selector,
    });
    return { state: record.snapshot.state, observation: publish(output, record) };
  } finally {
    await db.end({ timeout: 1 });
  }
}

async function main(command, opts) {
  if (command === "retain") {
    const output = outputDirectory(opts.get("output"));
    const { receipts, ...excerpt } = retainDispatchExcerpt(
      readLocal(opts.get("log"), maxDispatchLogBytes),
      {
        kind: "docker_timestamped_stdout",
        engineId: opts.get("engine-id"),
        containerId: opts.get("container-id"),
      },
      new Date().toISOString(),
    );
    return { ...excerpt, receipts: receipts.map((receipt) => publish(output, receipt)) };
  }
  if (command === "verify-lineage") {
    const policyFile = opts.has("policy") ? readLocal(opts.get("policy")) : undefined;
    const lineagePolicyFile = opts.has("lineage-policy")
      ? readLocal(opts.get("lineage-policy"))
      : undefined;
    return {
      ...assessClaimLineage(
        opts.get("capture-id"),
        ["receipt", "row"].flatMap((kind) =>
          opts.get(kind).map((path) => evidenceInput(kind, path)),
        ),
        opts.get("lineage").map((path) => evidenceInput("lineage", path)),
        policyFile ? parseJsonBytes(policyFile) : undefined,
        lineagePolicyFile ? parseJsonBytes(lineagePolicyFile) : undefined,
      ),
      policyFileDigest: policyFile ? dispatchSha256(policyFile) : null,
      lineagePolicyFileDigest: lineagePolicyFile ? dispatchSha256(lineagePolicyFile) : null,
    };
  }
  const policyFile = readLocal(opts.get("policy"));
  const policy = dispatchCapturePolicy.parse(parseJsonBytes(policyFile));
  if (command === "observe-lineage") return observeLineage(opts, policy);
  if (command === "observe") {
    const output = outputDirectory(opts.get("output"));
    const admitted = admitCaptureEvidence(evidenceInput("receipt", opts.get("receipt")), policy);
    if (!admitted.receipt) return { error: "receipt_not_admitted", reason: admitted.reason };
    const profile = receiptDataset(policy, admitted.receipt);
    const { dispatchId } = z
      .object({ dispatchId: dispatchLookupId })
      .strict()
      .parse(parseJsonBytes(readLocal(opts.get("selector"), 16 * 1024)));
    const url = process.env["DISPATCH_OBSERVER_DATABASE_URL"];
    if (!url) return { error: "observer_database_url_missing" };
    const { connectDispatchObserver, observeDispatchRow } =
      await import("../src/shared/infra/postgres/dispatch-capture-observer.server.ts");
    const db = connectDispatchObserver(profile, url);
    try {
      const record = await observeDispatchRow(db, {
        profile,
        receipt: admitted.receipt,
        receiptDigest: admitted.digest,
        dispatchId,
      });
      return { state: record.row.state, observation: publish(output, record) };
    } finally {
      await db.end({ timeout: 1 });
    }
  }
  const inputs = ["receipt", "row"].flatMap((kind) =>
    opts.get(kind).map((path) => evidenceInput(kind, path)),
  );
  const releaseInputs = ["build", "deployment"].flatMap((kind) =>
    opts.get(kind).map((path) => evidenceInput(kind, path)),
  );
  if (!opts.has("release-policy") && releaseInputs.length)
    return { error: "release_policy_missing" };
  const release = opts.has("release-policy")
    ? { inputs: releaseInputs, policy: parseJsonBytes(readLocal(opts.get("release-policy"))) }
    : undefined;
  return {
    ...assessDispatchCapture(opts.get("capture-id"), inputs, policy, release),
    policyFileDigest: dispatchSha256(policyFile),
  };
}

const [command, ...args] = process.argv.slice(2);
if (command === "--help") {
  console.log(usage);
} else {
  try {
    const output = await main(command, options(command, args));
    console.log(JSON.stringify(output, null, 2));
    if (output.error) process.exitCode = 2;
  } catch {
    // Input files, SQL errors, and connection failures can carry private values.
    console.error(
      `Dispatch capture command failed. Check arguments, evidence schemas, and local access.\n${usage}`,
    );
    process.exitCode = 2;
  }
}
