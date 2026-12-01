import {
  dispatchCapturePolicy,
  policyVersion,
  receiptVersion,
  rowVersion,
} from "../dispatch/capture-evidence.ts";
import { lineageObservationVersion, lineagePolicy } from "../dispatch/lineage-observation.ts";
import { configurePolicy, parseJsonBytes, unique } from "./admission.ts";
import {
  buildSchema,
  deploymentSchema,
  maxEvidenceBytes,
  policySchema,
  sha256,
} from "./contract.ts";
import {
  locator,
  maxAuditEvidence,
  pinKey,
  policyKinds,
  type AuditManifest,
  type InputKind,
  type LocalRead,
  type Pin,
} from "./readiness-contract.ts";

export const schemas: Record<InputKind, string> = {
  release_policy: policySchema,
  capture_policy: policyVersion,
  lineage_policy: "claim-lineage-policy-1.0.0",
  build: buildSchema,
  deployment: deploymentSchema,
  receipt: receiptVersion,
  row: rowVersion,
  lineage: lineageObservationVersion,
};

type FileInspection = {
  file: string;
  expectedDigest: string;
  actualDigest: string | null;
  schemaVersion: string | null;
  disposition: string;
  bytes?: Uint8Array;
  json?: unknown;
};

export function inspectFile(
  expectedDigest: string,
  input: LocalRead,
  schema: string,
): FileInspection {
  const base = {
    file: locator(expectedDigest),
    expectedDigest,
    actualDigest: null as string | null,
    schemaVersion: null as string | null,
  };
  if ("readError" in input) {
    return { ...base, disposition: input.readError };
  }
  if (input.bytes.length > maxEvidenceBytes) return { ...base, disposition: "too_large" };
  const bytes = new Uint8Array(input.bytes);
  const actualDigest = sha256(bytes);
  if (actualDigest !== expectedDigest)
    return { ...base, actualDigest, disposition: "digest_mismatch" };
  try {
    const json = parseJsonBytes(bytes);
    if (
      !json ||
      typeof json !== "object" ||
      !("schemaVersion" in json) ||
      json.schemaVersion !== schema
    )
      return { ...base, actualDigest, disposition: "unsupported_or_invalid_schema" };
    return {
      ...base,
      actualDigest,
      schemaVersion: schema,
      disposition: "bytes_matched",
      bytes,
      json,
    };
  } catch {
    return { ...base, actualDigest, disposition: "malformed_json" };
  }
}

function policyWithinLimits(value: unknown, depth = 0): boolean {
  if (depth > 6 || !value || typeof value !== "object") return false;
  return Object.values(value).every((field: unknown) =>
    Array.isArray(field)
      ? field.length <= maxAuditEvidence &&
        field.every(
          (item: unknown) =>
            !item || typeof item !== "object" || policyWithinLimits(item, depth + 1),
        )
      : !field || typeof field !== "object" || policyWithinLimits(field, depth + 1),
  );
}

export function inventory(manifest: AuditManifest, read: (digest: string) => LocalRead) {
  const policyFiles = policyKinds.map((kind) => ({
    kind,
    ...inspectFile(manifest.policies[kind], read(manifest.policies[kind]), schemas[kind]),
  }));
  function policyInput(index: number) {
    const value = policyFiles[index]?.json;
    return policyWithinLimits(value) ? value : undefined;
  }
  const release = configurePolicy(policyInput(0));
  const capture = dispatchCapturePolicy.safeParse(policyInput(1)).data;
  const lineage = lineagePolicy.safeParse(policyInput(2)).data;
  const configured = [Boolean(release.config), Boolean(capture), Boolean(lineage)];

  const revoked = new Set([
    ...(release.config?.revoked?.digests ?? []).flatMap((digest) =>
      (["build", "deployment"] as const).map((kind) => pinKey({ kind, digest })),
    ),
    ...(capture?.revokedDigests ?? []).flatMap((digest) =>
      (["receipt", "row"] as const).map((kind) => pinKey({ kind, digest })),
    ),
    ...(lineage?.revokedDigests ?? []).map((digest) => pinKey({ kind: "lineage", digest })),
  ]);
  const pinned = unique<Pin>(
    [
      ...(release.config?.pins ?? []),
      ...(capture?.pins ?? []),
      ...(lineage?.pins ?? []).map((digest) => ({ kind: "lineage", digest }) as const),
    ],
    pinKey,
  );
  const active = new Set(pinned.map(pinKey).filter((key) => !revoked.has(key)));
  const files = unique(manifest.evidence, pinKey).map((row) => {
    const key = pinKey(row);
    const file = inspectFile(row.digest, read(row.digest), schemas[row.kind]);
    const disposition =
      file.disposition !== "bytes_matched"
        ? file.disposition
        : revoked.has(key)
          ? "revoked"
          : active.has(key)
            ? "pinned"
            : "unpinned";
    return { ...row, ...file, disposition };
  });
  const listed = new Set(files.map(pinKey));
  const missing = pinned.filter((row) => active.has(pinKey(row)) && !listed.has(pinKey(row)));
  return {
    active,
    files,
    missing,
    release,
    capture,
    lineage,
    policies: policyFiles.map(({ bytes: _bytes, json: _json, ...file }, index) => ({
      ...file,
      disposition: configured[index]
        ? "configured"
        : file.disposition === "bytes_matched"
          ? "invalid_policy"
          : file.disposition,
    })),
  };
}
