/**
 * D5 canonical serialization, hashing, A snapshot construction and artifact I/O.
 *
 * The canonical JSON and JSONL functions are deliberately local copies of the deterministic
 * semantic-eval helpers: D5 must not import the resolver or the language detector to prove that
 * its own bytes are reproducible. SHA-256 comes from the pure, import-free implementation.
 */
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
  manifest: AManifest;
}

export interface BFiles {
  candidateRows: FrameRow[];
  dispositions: Disposition[];
  quarantine: QuarantineRecord[];
  candidateRowsText: string;
  dispositionsText: string;
  quarantineText: string;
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

function maxString(values: readonly string[]): string | undefined {
  if (values.length === 0) return undefined;
  return [...values].sort(byCodeUnits).at(-1);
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
  const maximumPublishedAt = maxString(publishedAtValues);
  const maximumCreatedAt = maxString(createdAtValues);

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
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    return fail(label, `cannot read ${path}: ${(e as Error).message}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (e) {
    return fail(label, `invalid JSON: ${(e as Error).message}`);
  }
}

export function readAFiles(dir: string): AFiles {
  const claimsText = readFileSync(join(dir, "claims.jsonl"), "utf8");
  const dispatchesText = readFileSync(join(dir, "dispatches.jsonl"), "utf8");
  const envelopes = parseJsonlRecords(claimsText, "A claims").map((v, i) =>
    validateEnvelope(v, `A claims line ${i + 1}`),
  );
  const dispatches = parseJsonlRecords(dispatchesText, "A dispatches").map((v, i) =>
    validateDispatch(v, `A dispatches line ${i + 1}`),
  );
  const manifest = validateAManifest(readJson(join(dir, "manifest.json"), "A manifest"));
  return { envelopes, dispatches, claimsText, dispatchesText, manifest };
}

export function writeAFiles(dir: string, files: AFiles): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "claims.jsonl"), files.claimsText);
  writeFileSync(join(dir, "dispatches.jsonl"), files.dispatchesText);
  writeFileSync(join(dir, "manifest.json"), `${canonicalJson(files.manifest)}\n`);
}

export function writeBFiles(dir: string, files: BFiles): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "candidate-rows.jsonl"), files.candidateRowsText);
  writeFileSync(join(dir, "dispositions.jsonl"), files.dispositionsText);
  writeFileSync(join(dir, "quarantine.jsonl"), files.quarantineText);
  writeFileSync(join(dir, "manifest.json"), `${canonicalJson(files.manifest)}\n`);
}

export function readBFiles(dir: string): BFiles {
  const candidateRowsText = readFileSync(join(dir, "candidate-rows.jsonl"), "utf8");
  const dispositionsText = readFileSync(join(dir, "dispositions.jsonl"), "utf8");
  const quarantineText = readFileSync(join(dir, "quarantine.jsonl"), "utf8");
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
