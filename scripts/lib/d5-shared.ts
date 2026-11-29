/**
 * D5 canonical serialization, hashing, A snapshot construction and artifact I/O.
 *
 * The canonical JSON and JSONL functions are deliberately local copies of the deterministic
 * semantic-eval helpers: D5 must not import the resolver or the language detector to prove that
 * its own bytes are reproducible. SHA-256 comes from the pure, import-free implementation.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "../../src/entities/normalization/sha256";
import type { FrameRow } from "../../src/entities/normalization/semantic-eval/types";
import {
  D5_RAW_SCHEMA_VERSION,
  fail,
  isRecord,
  validateAManifest,
  validateBManifest,
  validateDispatch,
  validateDisposition,
  validateEnvelope,
  validateQuarantineRecord,
  type AManifest,
  type BManifest,
  type ClaimOccurrenceEnvelope,
  type Diagnostic,
  type Disposition,
  type QuarantineRecord,
} from "./d5-types";

export interface AFiles {
  envelopes: ClaimOccurrenceEnvelope[];
  dispatches: Record<string, unknown>[];
  claimsText: string;
  dispatchesText: string;
  /** Exact bytes when read from disk. In-memory builds fall back to UTF-8 encoding of the text. */
  claimsBytes?: Uint8Array;
  dispatchesBytes?: Uint8Array;
  manifest: AManifest;
}

export interface BFiles {
  candidateRows: FrameRow[];
  dispositions: Disposition[];
  quarantine: QuarantineRecord[];
  candidateRowsText: string;
  dispositionsText: string;
  quarantineText: string;
  candidateRowsBytes?: Uint8Array;
  dispositionsBytes?: Uint8Array;
  quarantineBytes?: Uint8Array;
  manifest: BManifest;
}

/** UTF-16 code-unit order: never locale collation, never database order. */
export const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort(byCodeUnits)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(",")}}`;
}

/** Empty is exactly zero bytes; a non-empty file ends with one LF. */
export function toJsonl(records: readonly unknown[]): string {
  if (records.length === 0) return "";
  return `${records.map(canonicalJson).join("\n")}\n`;
}

export function hashText(text: string): string {
  return sha256Hex(text);
}

/** Hash the bytes that are actually on disk, not a lossy UTF-8 decode of them. */
export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function fileHash(bytes: Uint8Array | undefined, text: string): string {
  return hashBytes(bytes ?? Buffer.from(text, "utf8"));
}

/**
 * Fatal decoding: invalid UTF-8 must fail verification instead of silently becoming U+FFFD.
 * A genuine U+FFFD in stored text is encoded as EF BF BD and decodes normally.
 */
export function decodeUtf8Strict(buffer: Buffer, label: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (e) {
    return fail(label, `invalid UTF-8: ${(e as Error).message}`);
  }
}

export function readBytes(path: string, label: string): Buffer {
  try {
    return readFileSync(path);
  } catch (e) {
    return fail(label, `cannot read ${path}: ${(e as Error).message}`);
  }
}

export function hashCanon(value: unknown): string {
  return hashText(canonicalJson(value));
}

/**
 * Minor review finding R-internal: hashing a canonical array, not a `|`-joined string, makes the
 * ID list unambiguous (`["a","b|c"]` and `["a|b","c"]` hash differently). This is descriptive
 * snapshot metadata, not a completeness proof.
 */
export function hashIdList(ids: readonly string[]): string {
  return hashCanon([...ids].sort(byCodeUnits));
}

export function observedType(v: unknown): string {
  if (v === null) return "null";
  return typeof v;
}

export function hasOwn(o: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key);
}

export interface IdentifiedRow {
  id: string;
  data: unknown;
}

/**
 * The table `id` is the database identity. A JSONB document whose own id disagrees must abort A:
 * choosing the embedded id would make locators and the dispatch join point at different rows.
 */
export function checkTableIdentity(rows: readonly IdentifiedRow[], label: string): unknown[] {
  const seen = new Set<string>();
  return rows.map((row, i) => {
    if (typeof row.id !== "string" || row.id.trim().length === 0) {
      fail(`${label}[${i}].id`, "expected a non-empty table id");
    }
    if (seen.has(row.id)) fail(`${label}[${i}].id`, "duplicate table id");
    seen.add(row.id);
    if (!isRecord(row.data)) fail(`${label}[${i}].data`, "expected an object");
    if (row.data["id"] !== row.id) {
      fail(`${label}[${i}].data.id`, "JSONB id disagrees with the table id");
    }
    return row.data;
  });
}

export function sortDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      byCodeUnits(a.stage, b.stage) ||
      byCodeUnits(a.code, b.code) ||
      byCodeUnits(a.field ?? "", b.field ?? "") ||
      byCodeUnits(a.observedType ?? "", b.observedType ?? ""),
  );
}

const CLAIMS_ORDERING_RULE =
  "droneId asc (UTF-16 code units), specIndex asc, claimIndex asc, canonical JSON tie-break";
const DISPATCHES_ORDERING_RULE = "dispatch.id asc (UTF-16 code units)";

const ISO_WITH_TIMEZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Descriptive maxima compare UTC instants, not string order. Values without an explicit timezone
 * are skipped rather than guessed; original strings are kept, never rewritten.
 */
function maxTimestamp(values: readonly string[]): string | undefined {
  let best: { text: string; instant: number } | undefined;
  for (const text of values) {
    if (!ISO_WITH_TIMEZONE.test(text)) continue;
    const instant = Date.parse(text);
    if (!Number.isFinite(instant)) continue;
    if (
      best === undefined ||
      instant > best.instant ||
      (instant === best.instant && byCodeUnits(text, best.text) > 0)
    ) {
      best = { text, instant };
    }
  }
  return best?.text;
}

export function compareEnvelopeLocator(
  a: ClaimOccurrenceEnvelope,
  b: ClaimOccurrenceEnvelope,
): number {
  return (
    byCodeUnits(a.droneId, b.droneId) ||
    a.specIndex - b.specIndex ||
    a.claimIndex - b.claimIndex ||
    byCodeUnits(canonicalJson(a), canonicalJson(b))
  );
}

/**
 * Build A from rows already read in one repeatable-read transaction. This function never queries a
 * database; the exporter supplies both the rows and the independent count from that transaction.
 */
export function buildAFiles(input: {
  drones: readonly unknown[];
  dispatches: readonly unknown[];
  dispatchVerificationCount: number;
}): AFiles {
  const envelopes: ClaimOccurrenceEnvelope[] = [];
  const droneIds: string[] = [];
  const createdAtValues: string[] = [];
  let specAttributeRowCount = 0;
  let claimBearingSpecAttributeCount = 0;

  for (const [i, rawDrone] of input.drones.entries()) {
    if (!isRecord(rawDrone)) fail(`drones[${i}]`, "expected an object");
    const id = rawDrone["id"];
    if (typeof id !== "string" || id.trim().length === 0) {
      fail(`drones[${i}].id`, "expected a non-empty string");
    }
    if (typeof rawDrone["domain"] !== "string") fail(`drones[${i}].domain`, "expected a string");
    const specs = rawDrone["specs"];
    if (!Array.isArray(specs)) fail(`drones[${i}].specs`, "expected an array");
    if (typeof rawDrone["createdAt"] === "string") createdAtValues.push(rawDrone["createdAt"]);
    droneIds.push(id);
    const systemClass = rawDrone["systemClass"];

    for (const [specIndex, rawSpec] of specs.entries()) {
      specAttributeRowCount += 1;
      if (!isRecord(rawSpec)) fail(`drones[${i}].specs[${specIndex}]`, "expected an object");
      const specPath = `drones[${i}].specs[${specIndex}]`;
      for (const key of ["key", "label", "discoveredBy"] as const) {
        if (typeof rawSpec[key] !== "string") fail(`${specPath}.${key}`, "expected a string");
      }
      for (const key of ["unit", "semantic", "canonicalUnit", "contradictionCheckedAt"] as const) {
        if (key in rawSpec && typeof rawSpec[key] !== "string") {
          fail(`${specPath}.${key}`, "expected a string");
        }
      }
      const claims = rawSpec["claims"];
      if (!Array.isArray(claims)) fail(`${specPath}.claims`, "expected an array");
      if (claims.length > 0) claimBearingSpecAttributeCount += 1;

      const spec: ClaimOccurrenceEnvelope["spec"] = {
        key: rawSpec["key"] as string,
        label: rawSpec["label"] as string,
        discoveredBy: rawSpec["discoveredBy"] as string,
      };
      for (const key of ["unit", "semantic", "canonicalUnit", "contradictionCheckedAt"] as const) {
        if (key in rawSpec) spec[key] = rawSpec[key] as string;
      }

      for (const [claimIndex, rawClaim] of claims.entries()) {
        if (!isRecord(rawClaim)) fail(`${specPath}.claims[${claimIndex}]`, "expected an object");
        const envelope: ClaimOccurrenceEnvelope = {
          schemaVersion: D5_RAW_SCHEMA_VERSION,
          recordType: "claimOccurrence",
          droneId: id,
          droneDomain: rawDrone["domain"] as string,
          specIndex,
          spec,
          claimIndex,
          claim: { ...rawClaim },
        };
        if ("systemClass" in rawDrone) envelope.droneSystemClass = systemClass;
        envelopes.push(envelope);
      }
    }
  }

  const dispatches: Record<string, unknown>[] = [];
  const seenIds = new Set<string>();
  for (const [i, raw] of input.dispatches.entries()) {
    const dispatch = validateDispatch(raw, `dispatches[${i}]`);
    const id = dispatch["id"] as string;
    if (seenIds.has(id)) fail(`dispatches[${i}].id`, "duplicate dispatch id");
    seenIds.add(id);
    dispatches.push(dispatch);
    if (typeof dispatch["createdAt"] === "string") createdAtValues.push(dispatch["createdAt"]);
  }

  if (input.dispatchVerificationCount !== dispatches.length) {
    fail(
      "AManifest.dispatchVerificationCount",
      "verification count disagrees with exported dispatch rows",
    );
  }

  envelopes.sort(compareEnvelopeLocator);
  dispatches.sort((a, b) => byCodeUnits(a["id"] as string, b["id"] as string));

  const claimsText = toJsonl(envelopes);
  const dispatchesText = toJsonl(dispatches);
  const publishedAtValues = dispatches
    .map((d) => d["publishedAt"])
    .filter((v): v is string => typeof v === "string");
  const maximumPublishedAt = maxTimestamp(publishedAtValues);
  const maximumCreatedAt = maxTimestamp(createdAtValues);

  const manifest: AManifest = {
    stage: "raw",
    schemaVersion: D5_RAW_SCHEMA_VERSION,
    claimsSha256: hashText(claimsText),
    dispatchesSha256: hashText(dispatchesText),
    claimOccurrenceCount: envelopes.length,
    droneRowCount: input.drones.length,
    specAttributeRowCount,
    claimBearingSpecAttributeCount,
    dispatchRowCount: dispatches.length,
    dispatchVerificationCount: input.dispatchVerificationCount,
    claimsOrderingRule: CLAIMS_ORDERING_RULE,
    dispatchesOrderingRule: DISPATCHES_ORDERING_RULE,
    snapshotBoundary: {
      transactionIsolation: "repeatable read",
      orderedDroneIdSha256: hashIdList(droneIds),
      orderedDispatchIdSha256: hashIdList(dispatches.map((d) => d["id"] as string)),
      ...(maximumPublishedAt !== undefined ? { maximumPublishedAt } : {}),
      ...(maximumCreatedAt !== undefined ? { maximumCreatedAt } : {}),
    },
  };

  return { envelopes, dispatches, claimsText, dispatchesText, manifest };
}

function parseJsonlRecords(text: string, label: string): unknown[] {
  const out: unknown[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim().length === 0) continue;
    try {
      out.push(JSON.parse(line) as unknown);
    } catch (e) {
      fail(`${label} line ${i + 1}`, `invalid JSON: ${(e as Error).message}`);
    }
  }
  return out;
}

function readJson(path: string, label: string): unknown {
  const text = decodeUtf8Strict(readBytes(path, label), label);
  try {
    return JSON.parse(text) as unknown;
  } catch (e) {
    return fail(label, `invalid JSON: ${(e as Error).message}`);
  }
}

export function readAFiles(dir: string): AFiles {
  const claimsBytes = readBytes(join(dir, "claims.jsonl"), "A claims");
  const dispatchesBytes = readBytes(join(dir, "dispatches.jsonl"), "A dispatches");
  const claimsText = decodeUtf8Strict(claimsBytes, "A claims");
  const dispatchesText = decodeUtf8Strict(dispatchesBytes, "A dispatches");
  const envelopes = parseJsonlRecords(claimsText, "A claims").map((v, i) =>
    validateEnvelope(v, `A claims line ${i + 1}`),
  );
  const dispatches = parseJsonlRecords(dispatchesText, "A dispatches").map((v, i) =>
    validateDispatch(v, `A dispatches line ${i + 1}`),
  );
  const manifest = validateAManifest(readJson(join(dir, "manifest.json"), "A manifest"));
  return {
    envelopes,
    dispatches,
    claimsText,
    dispatchesText,
    claimsBytes,
    dispatchesBytes,
    manifest,
  };
}

export function writeAFiles(dir: string, files: AFiles): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "claims.jsonl"), Buffer.from(files.claimsText, "utf8"));
  writeFileSync(join(dir, "dispatches.jsonl"), Buffer.from(files.dispatchesText, "utf8"));
  writeFileSync(
    join(dir, "manifest.json"),
    Buffer.from(`${canonicalJson(files.manifest)}\n`, "utf8"),
  );
}

export function writeBFiles(dir: string, files: BFiles): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "candidate-rows.jsonl"), Buffer.from(files.candidateRowsText, "utf8"));
  writeFileSync(join(dir, "dispositions.jsonl"), Buffer.from(files.dispositionsText, "utf8"));
  writeFileSync(join(dir, "quarantine.jsonl"), Buffer.from(files.quarantineText, "utf8"));
  writeFileSync(
    join(dir, "manifest.json"),
    Buffer.from(`${canonicalJson(files.manifest)}\n`, "utf8"),
  );
}

export function readBFiles(dir: string): BFiles {
  const candidateRowsBytes = readBytes(join(dir, "candidate-rows.jsonl"), "B candidate rows");
  const dispositionsBytes = readBytes(join(dir, "dispositions.jsonl"), "B dispositions");
  const quarantineBytes = readBytes(join(dir, "quarantine.jsonl"), "B quarantine");
  const candidateRowsText = decodeUtf8Strict(candidateRowsBytes, "B candidate rows");
  const dispositionsText = decodeUtf8Strict(dispositionsBytes, "B dispositions");
  const quarantineText = decodeUtf8Strict(quarantineBytes, "B quarantine");
  const candidateRows = parseJsonlRecords(candidateRowsText, "B candidate rows") as FrameRow[];
  const dispositions = parseJsonlRecords(dispositionsText, "B dispositions").map((v, i) =>
    validateDisposition(v, `B dispositions line ${i + 1}`),
  );
  const quarantine = parseJsonlRecords(quarantineText, "B quarantine").map((v, i) =>
    validateQuarantineRecord(v, `B quarantine line ${i + 1}`),
  );
  const manifest = validateBManifest(readJson(join(dir, "manifest.json"), "B manifest"));
  return {
    candidateRows,
    dispositions,
    quarantine,
    candidateRowsText,
    dispositionsText,
    quarantineText,
    candidateRowsBytes,
    dispositionsBytes,
    quarantineBytes,
    manifest,
  };
}

export function refuseIfNotEmpty(dir: string): string | undefined {
  if (existsSync(dir)) {
    const entries = readdirSync(dir);
    if (entries.length > 0) return `${dir} is not empty: a frozen artifact is never rewritten`;
  }
  return undefined;
}
