/**
 * D5 artifact contracts: the exact, version-bound shapes of A and B records.
 *
 * Pure data. No database, no file I/O, no resolver or detector import. The CLIs own every side
 * effect; these validators are what d5-verify replays against a written artifact.
 */

export const D5_RAW_SCHEMA_VERSION = "d5-raw-1.0.0";
export const D5_CANDIDATE_SCHEMA_VERSION = "d5-candidate-1.0.0";
export const D5_E2_CONSUMER_SCHEMA_VERSION = "1.2.0";

export type UnknownValue = unknown;

export const isRecord = (v: UnknownValue): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Declared field order is storage order in A, not TypeScript declaration order. */
export const SYSTEM_CLASSES = [
  "platform",
  "family",
  "complex",
  "subsystem",
  "effector",
  "payload_ew",
] as const;

export interface SpecProjection {
  key: string;
  label: string;
  unit?: string;
  semantic?: string;
  canonicalUnit?: string;
  discoveredBy: string;
  contradictionCheckedAt?: string;
}

/** One stored SpecClaim plus the parent context needed to replay every B decision. */
export interface ClaimOccurrenceEnvelope {
  schemaVersion: typeof D5_RAW_SCHEMA_VERSION;
  recordType: "claimOccurrence";
  droneId: string;
  droneDomain: string;
  /** Preserved as stored: a wrong-typed value is a C5 quarantine, not an A repair. */
  droneSystemClass?: UnknownValue;
  specIndex: number;
  spec: SpecProjection;
  claimIndex: number;
  claim: Record<string, unknown>;
}

export interface AManifest {
  stage: "raw";
  schemaVersion: typeof D5_RAW_SCHEMA_VERSION;
  claimsSha256: string;
  dispatchesSha256: string;
  claimOccurrenceCount: number;
  droneRowCount: number;
  specAttributeRowCount: number;
  claimBearingSpecAttributeCount: number;
  dispatchRowCount: number;
  dispatchVerificationCount: number;
  claimsOrderingRule: string;
  dispatchesOrderingRule: string;
  snapshotBoundary: {
    transactionIsolation: "repeatable read";
    orderedDroneIdSha256: string;
    orderedDispatchIdSha256: string;
    maximumPublishedAt?: string;
    maximumCreatedAt?: string;
  };
}

export interface Locator {
  droneId: string;
  specIndex: number;
  claimIndex: number;
}

export interface Diagnostic {
  stage: string;
  code: string;
  field?: string;
  observedType?: string;
}

interface DispositionBase {
  schemaVersion: typeof D5_CANDIDATE_SCHEMA_VERSION;
  transformationVersion: string;
  locator: Locator;
  claimId?: string;
  aClaimSha256: string;
  diagnostics: readonly Diagnostic[];
}

export type Disposition =
  | (DispositionBase & {
      primaryOutcome: "candidate";
      primaryStage: "all_checks_passed";
      primaryReason: null;
      candidateOrdinal: number;
      candidateRowSha256: string;
    })
  | (DispositionBase & {
      primaryOutcome: "excluded";
      primaryStage: string;
      primaryReason: string;
      candidateOrdinal: null;
      candidateRowSha256: null;
    })
  | (DispositionBase & {
      primaryOutcome: "quarantined";
      primaryStage: string;
      primaryReason: string;
      candidateOrdinal: null;
      candidateRowSha256: null;
    });

export type QuarantineRecord = DispositionBase & {
  primaryStage: string;
  primaryReason: string;
};

export interface BManifest {
  stage: "candidate";
  schemaVersion: typeof D5_CANDIDATE_SCHEMA_VERSION;
  transformationVersion: string;
  e2ConsumerSchemaVersion: typeof D5_E2_CONSUMER_SCHEMA_VERSION;
  aManifestSha256: string;
  aClaimsSha256: string;
  aDispatchesSha256: string;
  candidateRowsSha256: string;
  dispositionsSha256: string;
  quarantineSha256: string;
  occurrenceCount: number;
  candidateCount: number;
  excludedCount: number;
  quarantinedCount: number;
  orderingRule: string;
}

/**
 * A version-bound profile. An empty profile is fail-closed: no publishedAt and no contentHash can
 * be accepted without a positive, versioned proof. The CLI only exposes the fail-closed profile;
 * tests construct named profiles directly so that every accept path stays a deliberate choice.
 *
 * LIMITATION (review finding I5): a non-empty profile is a test seam, not a production mechanism.
 * It checks that a proof string exists; it does not verify the versioned adapter/period/implementation
 * chain the contract requires. No positive production profile is exposed by any CLI, and none may
 * be activated until the register is reproducible and tied to the exact transformation version.
 */
export interface D5Profile {
  readonly version: string;
  /** sourceId -> identifier of the versioned proof that this source wrote publication time. */
  readonly publicationProvenance: Readonly<Record<string, string>>;
  /** `${sourceId}:dispatch` or `${sourceId}:lineage` -> named SimHash implementation version. */
  readonly hashProducers: Readonly<Record<string, string>>;
}

export const FAIL_CLOSED_PROFILE: D5Profile = {
  version: "fail-closed-v1",
  publicationProvenance: {},
  hashProducers: {},
};

export function transformationVersion(profile: D5Profile): string {
  return `${D5_CANDIDATE_SCHEMA_VERSION}+${profile.version}`;
}

export function profileForVersion(version: string): D5Profile | undefined {
  return version === transformationVersion(FAIL_CLOSED_PROFILE) ? FAIL_CLOSED_PROFILE : undefined;
}

// ─── Validation helpers ─────────────────────────────────────────────────────────────────────────

export function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

function assertKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
  path: string,
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${path}.${key}`, "unexpected field in frozen artifact");
  }
  for (const key of required) {
    if (!(key in value)) fail(`${path}.${key}`, "required field is missing");
  }
}

function str(value: Record<string, unknown>, key: string, path: string, nonEmpty = false): string {
  const v = value[key];
  if (typeof v !== "string") fail(`${path}.${key}`, "expected a string");
  if (nonEmpty && v.trim().length === 0) fail(`${path}.${key}`, "must not be empty");
  return v;
}

function count(value: Record<string, unknown>, key: string, path: string): number {
  const v = value[key];
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
    fail(`${path}.${key}`, "expected a non-negative safe integer");
  }
  return v;
}

const HASH64 = /^[0-9a-f]{64}$/;

function hash(value: Record<string, unknown>, key: string, path: string): string {
  const v = str(value, key, path);
  if (!HASH64.test(v)) fail(`${path}.${key}`, "expected a lowercase 64-hex SHA-256");
  return v;
}

export function validateLocator(value: unknown, path: string): Locator {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(value, ["droneId", "specIndex", "claimIndex"], [], path);
  return {
    droneId: str(value, "droneId", path, true),
    specIndex: count(value, "specIndex", path),
    claimIndex: count(value, "claimIndex", path),
  };
}

export function validateDiagnostic(value: unknown, path: string): Diagnostic {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(value, ["stage", "code"], ["field", "observedType"], path);
  const out: Diagnostic = {
    stage: str(value, "stage", path, true),
    code: str(value, "code", path, true),
  };
  if ("field" in value) out.field = str(value, "field", path, true);
  if ("observedType" in value) out.observedType = str(value, "observedType", path, true);
  return out;
}

export function validateSpecProjection(value: unknown, path: string): SpecProjection {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(
    value,
    ["key", "label", "discoveredBy"],
    ["unit", "semantic", "canonicalUnit", "contradictionCheckedAt"],
    path,
  );
  const out: SpecProjection = {
    key: str(value, "key", path),
    label: str(value, "label", path),
    discoveredBy: str(value, "discoveredBy", path),
  };
  for (const key of ["unit", "semantic", "canonicalUnit", "contradictionCheckedAt"] as const) {
    if (key in value) out[key] = str(value, key, path);
  }
  return out;
}

/** A claim value that cannot be localized is an A structural abort, not a B quarantine. */
export function validateEnvelope(value: unknown, path: string): ClaimOccurrenceEnvelope {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(
    value,
    [
      "schemaVersion",
      "recordType",
      "droneId",
      "droneDomain",
      "specIndex",
      "spec",
      "claimIndex",
      "claim",
    ],
    ["droneSystemClass"],
    path,
  );
  if (value["schemaVersion"] !== D5_RAW_SCHEMA_VERSION) {
    fail(`${path}.schemaVersion`, `expected ${D5_RAW_SCHEMA_VERSION}`);
  }
  if (value["recordType"] !== "claimOccurrence")
    fail(`${path}.recordType`, "unexpected record type");
  const out: ClaimOccurrenceEnvelope = {
    schemaVersion: D5_RAW_SCHEMA_VERSION,
    recordType: "claimOccurrence",
    droneId: str(value, "droneId", path, true),
    droneDomain: str(value, "droneDomain", path),
    specIndex: count(value, "specIndex", path),
    spec: validateSpecProjection(value["spec"], `${path}.spec`),
    claimIndex: count(value, "claimIndex", path),
    claim: value["claim"] as Record<string, unknown>,
  };
  if (!isRecord(value["claim"])) fail(`${path}.claim`, "expected a non-array object");
  if ("droneSystemClass" in value) out.droneSystemClass = value["droneSystemClass"];
  return out;
}

const DISPATCH_REQUIRED = [
  "id",
  "sourceId",
  "sourceName",
  "externalId",
  "url",
  "text",
  "createdAt",
  "status",
] as const;

const DISPATCH_STATUSES = new Set(["pending", "processed", "irrelevant", "failed", "duplicate"]);

/** A double-encoded JSONB value is structural corruption in A; it is never repaired here. */
export function validateDispatch(value: unknown, path: string): Record<string, unknown> {
  if (typeof value === "string") fail(path, "JSONB stored as a JSON string");
  if (!isRecord(value)) fail(path, "expected an object");
  for (const key of DISPATCH_REQUIRED) {
    if (!(key in value)) fail(`${path}.${key}`, "required field is missing");
    if (typeof value[key] !== "string") fail(`${path}.${key}`, "expected a string");
  }
  if (!DISPATCH_STATUSES.has(value["status"] as string)) {
    fail(`${path}.status`, "invalid dispatch status");
  }
  return { ...value };
}

export function validateAManifest(value: unknown, path = "AManifest"): AManifest {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(
    value,
    [
      "stage",
      "schemaVersion",
      "claimsSha256",
      "dispatchesSha256",
      "claimOccurrenceCount",
      "droneRowCount",
      "specAttributeRowCount",
      "claimBearingSpecAttributeCount",
      "dispatchRowCount",
      "dispatchVerificationCount",
      "claimsOrderingRule",
      "dispatchesOrderingRule",
      "snapshotBoundary",
    ],
    [],
    path,
  );
  if (value["stage"] !== "raw") fail(`${path}.stage`, "expected raw");
  if (value["schemaVersion"] !== D5_RAW_SCHEMA_VERSION) {
    fail(`${path}.schemaVersion`, `expected ${D5_RAW_SCHEMA_VERSION}`);
  }
  const boundary = value["snapshotBoundary"];
  if (!isRecord(boundary)) fail(`${path}.snapshotBoundary`, "expected an object");
  assertKeys(
    boundary,
    ["transactionIsolation", "orderedDroneIdSha256", "orderedDispatchIdSha256"],
    ["maximumPublishedAt", "maximumCreatedAt"],
    `${path}.snapshotBoundary`,
  );
  if (boundary["transactionIsolation"] !== "repeatable read") {
    fail(`${path}.snapshotBoundary.transactionIsolation`, "expected repeatable read");
  }
  const out: AManifest = {
    stage: "raw",
    schemaVersion: D5_RAW_SCHEMA_VERSION,
    claimsSha256: hash(value, "claimsSha256", path),
    dispatchesSha256: hash(value, "dispatchesSha256", path),
    claimOccurrenceCount: count(value, "claimOccurrenceCount", path),
    droneRowCount: count(value, "droneRowCount", path),
    specAttributeRowCount: count(value, "specAttributeRowCount", path),
    claimBearingSpecAttributeCount: count(value, "claimBearingSpecAttributeCount", path),
    dispatchRowCount: count(value, "dispatchRowCount", path),
    dispatchVerificationCount: count(value, "dispatchVerificationCount", path),
    claimsOrderingRule: str(value, "claimsOrderingRule", path, true),
    dispatchesOrderingRule: str(value, "dispatchesOrderingRule", path, true),
    snapshotBoundary: {
      transactionIsolation: "repeatable read",
      orderedDroneIdSha256: hash(boundary, "orderedDroneIdSha256", `${path}.snapshotBoundary`),
      orderedDispatchIdSha256: hash(
        boundary,
        "orderedDispatchIdSha256",
        `${path}.snapshotBoundary`,
      ),
    },
  };
  for (const key of ["maximumPublishedAt", "maximumCreatedAt"] as const) {
    if (key in boundary) out.snapshotBoundary[key] = str(boundary, key, `${path}.snapshotBoundary`);
  }
  return out;
}

export function validateDisposition(value: unknown, path: string): Disposition {
  if (!isRecord(value)) fail(path, "expected an object");
  const base = [
    "schemaVersion",
    "transformationVersion",
    "locator",
    "aClaimSha256",
    "diagnostics",
  ] as const;
  const outcome = value["primaryOutcome"];
  if (outcome === "candidate") {
    assertKeys(
      value,
      [
        ...base,
        "primaryOutcome",
        "primaryStage",
        "primaryReason",
        "candidateOrdinal",
        "candidateRowSha256",
      ],
      ["claimId"],
      path,
    );
    if (value["primaryStage"] !== "all_checks_passed")
      fail(`${path}.primaryStage`, "unexpected stage");
    if (value["primaryReason"] !== null)
      fail(`${path}.primaryReason`, "must be null for candidates");
    const ordinal = value["candidateOrdinal"];
    if (typeof ordinal !== "number" || !Number.isSafeInteger(ordinal) || ordinal < 1) {
      fail(`${path}.candidateOrdinal`, "expected a positive safe integer");
    }
    return {
      schemaVersion: D5_CANDIDATE_SCHEMA_VERSION,
      transformationVersion: str(value, "transformationVersion", path, true),
      locator: validateLocator(value["locator"], `${path}.locator`),
      ...("claimId" in value ? { claimId: str(value, "claimId", path, true) } : {}),
      aClaimSha256: hash(value, "aClaimSha256", path),
      diagnostics: validateDiagnostics(value["diagnostics"], `${path}.diagnostics`),
      primaryOutcome: "candidate",
      primaryStage: "all_checks_passed",
      primaryReason: null,
      candidateOrdinal: ordinal,
      candidateRowSha256: hash(value, "candidateRowSha256", path),
    };
  }
  if (outcome === "excluded" || outcome === "quarantined") {
    assertKeys(
      value,
      [
        ...base,
        "primaryOutcome",
        "primaryStage",
        "primaryReason",
        "candidateOrdinal",
        "candidateRowSha256",
      ],
      ["claimId"],
      path,
    );
    if (value["candidateOrdinal"] !== null || value["candidateRowSha256"] !== null) {
      fail(path, "candidate fields must be null outside candidates");
    }
    return {
      schemaVersion: D5_CANDIDATE_SCHEMA_VERSION,
      transformationVersion: str(value, "transformationVersion", path, true),
      locator: validateLocator(value["locator"], `${path}.locator`),
      ...("claimId" in value ? { claimId: str(value, "claimId", path, true) } : {}),
      aClaimSha256: hash(value, "aClaimSha256", path),
      diagnostics: validateDiagnostics(value["diagnostics"], `${path}.diagnostics`),
      primaryOutcome: outcome,
      primaryStage: str(value, "primaryStage", path, true),
      primaryReason: str(value, "primaryReason", path, true),
      candidateOrdinal: null,
      candidateRowSha256: null,
    };
  }
  return fail(`${path}.primaryOutcome`, "expected candidate, excluded or quarantined");
}

export function validateQuarantineRecord(value: unknown, path: string): QuarantineRecord {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(
    value,
    [
      "schemaVersion",
      "transformationVersion",
      "locator",
      "aClaimSha256",
      "diagnostics",
      "primaryStage",
      "primaryReason",
    ],
    ["claimId"],
    path,
  );
  return {
    schemaVersion: D5_CANDIDATE_SCHEMA_VERSION,
    transformationVersion: str(value, "transformationVersion", path, true),
    locator: validateLocator(value["locator"], `${path}.locator`),
    ...("claimId" in value ? { claimId: str(value, "claimId", path, true) } : {}),
    aClaimSha256: hash(value, "aClaimSha256", path),
    diagnostics: validateDiagnostics(value["diagnostics"], `${path}.diagnostics`),
    primaryStage: str(value, "primaryStage", path, true),
    primaryReason: str(value, "primaryReason", path, true),
  };
}

function validateDiagnostics(value: unknown, path: string): readonly Diagnostic[] {
  if (!Array.isArray(value)) fail(path, "expected an array");
  return value.map((d, i) => validateDiagnostic(d, `${path}[${i}]`));
}

export function validateBManifest(value: unknown, path = "BManifest"): BManifest {
  if (!isRecord(value)) fail(path, "expected an object");
  assertKeys(
    value,
    [
      "stage",
      "schemaVersion",
      "transformationVersion",
      "e2ConsumerSchemaVersion",
      "aManifestSha256",
      "aClaimsSha256",
      "aDispatchesSha256",
      "candidateRowsSha256",
      "dispositionsSha256",
      "quarantineSha256",
      "occurrenceCount",
      "candidateCount",
      "excludedCount",
      "quarantinedCount",
      "orderingRule",
    ],
    [],
    path,
  );
  if (value["stage"] !== "candidate") fail(`${path}.stage`, "expected candidate");
  if (value["schemaVersion"] !== D5_CANDIDATE_SCHEMA_VERSION) {
    fail(`${path}.schemaVersion`, `expected ${D5_CANDIDATE_SCHEMA_VERSION}`);
  }
  if (value["e2ConsumerSchemaVersion"] !== D5_E2_CONSUMER_SCHEMA_VERSION) {
    fail(`${path}.e2ConsumerSchemaVersion`, `expected ${D5_E2_CONSUMER_SCHEMA_VERSION}`);
  }
  return {
    stage: "candidate",
    schemaVersion: D5_CANDIDATE_SCHEMA_VERSION,
    transformationVersion: str(value, "transformationVersion", path, true),
    e2ConsumerSchemaVersion: D5_E2_CONSUMER_SCHEMA_VERSION,
    aManifestSha256: hash(value, "aManifestSha256", path),
    aClaimsSha256: hash(value, "aClaimsSha256", path),
    aDispatchesSha256: hash(value, "aDispatchesSha256", path),
    candidateRowsSha256: hash(value, "candidateRowsSha256", path),
    dispositionsSha256: hash(value, "dispositionsSha256", path),
    quarantineSha256: hash(value, "quarantineSha256", path),
    occurrenceCount: count(value, "occurrenceCount", path),
    candidateCount: count(value, "candidateCount", path),
    excludedCount: count(value, "excludedCount", path),
    quarantinedCount: count(value, "quarantinedCount", path),
    orderingRule: str(value, "orderingRule", path, true),
  };
}
