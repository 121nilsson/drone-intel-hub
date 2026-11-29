# D5 — Historical population export contract

**Status:** policy decisions closed; documentation revised after independent contract review and awaiting renewed review. No implementation, export, population freeze, sample draw, resolver run or E2 run is authorized by this document.

**Reference commit:** `0bddebabcdd4a22947ec1853389169ea5ea7c579` (verified as current checkout when this document was created).

**Labels used below:**

- **[Verifierat kodfakta]** — established by source, validator, test or documentation at the reference commit.
- **[Beslutad kontraktsregel]** — decided by maintainer decisions C1a–C15 or by the accepted technical contract.
- **[Arkitektur bevarad]** — inherited from the accepted A/B architecture and not reopened by the C decisions.
- **[Uppskjuten funktion]** — deliberately not implemented in this D5 version.
- **[Overifierat]** — would require database inspection or a future implementation; not asserted here.

---

## 1. Purpose and scope

D5 defines a reproducible, read-only and independently verifiable basis for the E2 1.2.0 historical evaluation population. It separates an immutable raw database snapshot (A) from a deterministic transformation into E2 candidate input and dispositions (B).

**[Arkitektur bevarad]** Two independently versioned artifacts are used:

- **A — immutable raw snapshot**, version `d5-raw-1.0.0`.
- **B — derived E2 candidate population and dispositions**, version `d5-candidate-1.0.0`.

**[Beslutad kontraktsregel]** The frozen E2 consumer remains E2 1.2.0 (`src/entities/normalization/semantic-eval/e2/types.ts:15`). D5 B emits FrameRow-compatible input only. E2 derives its own fields during population freezing (`src/entities/normalization/semantic-eval/e2/population.ts:125-153` och `src/entities/normalization/semantic-eval/e2/population.ts:200-202`).

**[Verifierat kodfakta]** The historical frame requirements are documented in `docs/semantic-resolver-v1.3.0-plan.md:703-738`: read-only source, documented population, recorded exclusions, content hashes, no rewrite of historical data, and exact recreation from the frozen export file and hash.

---

## 2. Explicit non-goals

**[Beslutad kontraktsregel]** This contract does not:

- write to the database;
- export an actual historical population;
- generate B artifacts;
- freeze a population;
- register a draw seed in Git;
- select a sample;
- run blind adjudication;
- run resolver 1.2.0 or 1.3.0;
- implement D0, D1 or Phase 3.2 work;
- change production behavior;
- modify the six pre-existing untracked Phase 3.2 artifacts;
- create commits or branches.

**[Verifierat kodfakta]** `verification_audit` is explicitly excluded from the historical frame (`docs/semantic-resolver-v1.3.0-plan.md:709`).

**[Uppskjuten funktion]** Post-level deduplication described in `docs/phase-3-hybrid-semantic-registry.md:1214-1217` is postponed by C10.

---

## 3. A/B artifact definitions

### 3.1 A — immutable raw snapshot

**[Arkitektur bevarad]** A consists of:

- a claims file containing one explicit occurrence envelope per stored claim occurrence;
- a dispatches file containing the exported stored dispatch records;
- an A manifest with exact file hashes, counts, ordering metadata and snapshot-boundary metadata.

**[Beslutad kontraktsregel — precisering av redan beslutad A-struktur]** The claims file does not contain bare SpecClaim objects. Each line is an occurrence envelope with the parent context needed to reproduce every B decision:

```json
{
  "schemaVersion": "d5-raw-1.0.0",
  "recordType": "claimOccurrence",
  "droneId": "...",
  "droneDomain": "...",
  "droneSystemClass": "platform",
  "specIndex": 0,
  "spec": {
    "key": "...",
    "label": "...",
    "unit": "...",
    "semantic": "...",
    "canonicalUnit": "...",
    "discoveredBy": "..."
  },
  "claimIndex": 0,
  "claim": {}
}
```

The `spec` member is a projection of the stored SpecAttribute containing every SpecAttribute field except `claims`: required `key`, `label` and `discoveredBy`, plus optional `unit`, `semantic`, `canonicalUnit` and `contradictionCheckedAt`. These requirements follow `SpecAttribute`. A stored SpecAttribute lacking `discoveredBy` is structurally invalid A; no default value is invented. The projection does not duplicate `spec.claims` in each envelope. The one claim belonging to the envelope is the `claim` member, containing the complete stored SpecClaim field values. "Complete" means field values are preserved; canonical JSON serialization does not preserve original JSON bytes, key order or whitespace. The full original claims array is reconstructed by grouping envelopes on `(droneId, specIndex)` and sorting by `claimIndex`; no original claim occurrence is lost. Empty `claims` arrays and Drone rows with no claims produce no occurrence envelope and are not reconstructable from the claims file; A is defined as a claim-occurrence snapshot for B purposes, and the A manifest records the counted Drone/SpecAttribute/claim totals separately. `specIndex` and `claimIndex` are storage locators only and are not `occurrenceIndex`. If the stored claim object itself carries an extra JSONB property named `occurrenceIndex`, it remains inside `claim` and is handled by C4 as actual stored data, not as a guaranteed TypeScript field. `droneSystemClass` is omitted when absent. Optional spec members are omitted when absent.

**[Beslutad kontraktsregel — A export scope]** The declared SQL export scope is:

- all Drone rows visible to the read-only repeatable-read transaction; every SpecAttribute in those rows is in scope, and every SpecClaim in every SpecAttribute produces one occurrence envelope;
- all RawDispatch rows visible to the same transaction, including dispatches not referenced by any claim;
- all claims in scope are exported, including analyst-created, analyst-moved and chained-move claims; C1a–C15 classify them in B rather than filtering them in A;
- rows deleted before the transaction are not visible and are not reconstructed; A does not claim to restore archived or removed history;
- the snapshot boundary is the repeatable-read transaction itself, recorded in the A manifest through counts, ordered ID hashes and descriptive maximum timestamps; no wall-clock field is part of A content.

**[Verified repository fact]** The application `PostgresStore.load` configuration caps dispatches at 3000 rows (`src/shared/infra/postgres/postgres-store.server.ts:21`). The ordinary application repository must not be used as the A export reader for dispatches.

**[Beslutad kontraktsregel]** A export must query the full dispatch population directly with the same repeatable-read transaction. No application-level cap, including the 3000-row `dispatches` cap, may truncate A. The A manifest records the exported dispatch count and a verification count obtained from the same transaction; a mismatch fails A verification. A truncated export can never verify green.

**[Beslutad kontraktsregel]** Unreferenced dispatch rows do not create artificial claim occurrences or B accounting entries. Their status is relevant only when a B10-resolved claim references them.

**[Beslutad kontraktsregel]** A:

- preserves original stored values and relationships;
- performs no deduplication, normalization, interpretation or repair;
- preserves original claim-array positions in locators;
- preserves evidence, raw and dispatch text as separate fields;
- preserves all timestamps present in the stored records;
- serializes claims as canonical JSONL in ascending `(droneId, specIndex, claimIndex)` order, with canonical JSON as the tie-break;
- serializes dispatches as canonical JSONL in ascending `dispatch.id` order;
- hashes exact exported bytes.

**[Verifierat kodfakta]** `SpecClaim` fields are defined in `src/entities/drone/types.ts:36-111`; `SpecAttribute` fields in `src/entities/drone/types.ts:324-338`; `Drone.domain` and `Drone.systemClass` in `src/entities/drone/types.ts:480-542`; `RawDispatch` fields in `src/entities/dispatch/types.ts:16-71`; JSONB storage in `src/shared/infra/postgres/postgres-store.server.ts:187-225`.

**[Beslutad kontraktsregel — A manifest schema]** The A manifest has this exact required shape:

```ts
type AManifest = {
  stage: "raw";
  schemaVersion: "d5-raw-1.0.0";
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
};
```

Invariants:

- `claimOccurrenceCount` equals both the claims-file line count and the SQL count of SpecClaims in scope.
- `dispatchRowCount` equals both the dispatches-file line count and the SQL count of RawDispatch rows in scope.
- `dispatchVerificationCount` must equal `dispatchRowCount`; any mismatch fails A verification.
- `claimBearingSpecAttributeCount <= specAttributeRowCount`; empty SpecAttributes are counted in the latter only.
- Ordered ID hashes are SHA-256 of the sorted ID list joined with `|`.
- The manifest contains no self-referential hash and no wall-clock generation time.

### 3.2 A authenticity and reporting limits

**[Beslutad kontraktsregel — C12]** The following statements about A are permitted:

- A preserves the stored field values of exported claim occurrences and exported dispatch rows.
- A files can be verified with SHA-256.
- B can be reproduced from A and the transformation version.
- Stored relations and analyst move markers can be audited against A.

**[Beslutad kontraktsregel — C12]** The following statements are not permitted:

- A contains original network bytes.
- A proves that the external source published exactly the stored text.
- A proves that the external source was authentic or unchanged.
- File hashes prove that the database or export contained all relevant rows.

**[Beslutad kontraktsregel]** Completeness is checked against the declared SQL scope, row counts and accounting, not by export-file hashes alone. Empty SpecAttributes and Drone rows without claims are not represented as objects in the claims file; A records their counts only. Structure metadata is not a full reconstruction of omitted objects.

### 3.3 B — derived candidate population and dispositions

**[Arkitektur bevarad]** B consists of:

- `candidate-rows.jsonl` — FrameRow-compatible candidates;
- `dispositions.jsonl` — one primary disposition per A claim occurrence;
- `quarantine.jsonl` — detail for quarantined occurrences;
- a B manifest referencing A hashes and the transformation version.

**[Beslutad kontraktsregel]** B is a pure function of A plus an explicit transformation version. B never queries the database and never invents provenance.

**[Beslutad kontraktsregel]** B does not add E2-derived fields to FrameRow. The following remain E2-derived: `exampleId`, `sourceClusterId`, `evidenceClusterId`, `routingStratum`, `family`, `frameId` and `schemaVersion`.

### 3.4 Exact B artifact schemas

**[Beslutad kontraktsregel — implementation precision]** Every non-empty B JSONL file uses canonical JSON objects joined by LF with a trailing LF. An empty B file is exactly zero bytes; it does not contain a lone newline. Every non-empty file is sorted by `(droneId, specIndex, claimIndex)`; candidate rows use the A locator order, and duplicate FrameRow values remain separate lines with separate `candidateOrdinal` values.

`candidate-rows.jsonl` contains one FrameRow object per `B_candidate` occurrence, with no added fields. `dispositions.jsonl` contains one record per A claim occurrence. Its exact discriminated schema is:

```ts
type Locator = { droneId: string; specIndex: number; claimIndex: number };

type Diagnostic = {
  stage: string;
  code: string;
  field?: string;
  observedType?: string;
};

type DispositionBase = {
  schemaVersion: "d5-candidate-1.0.0";
  transformationVersion: string;
  locator: Locator;
  claimId?: string;
  aClaimSha256: string;
  diagnostics: readonly Diagnostic[];
};

type Disposition =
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
```

`claimId` is omitted entirely when absent; it is never `null`. `primaryReason` is `null` for candidates and a string for excluded/quarantined outcomes. `candidateOrdinal` is the 1-based line number in `candidate-rows.jsonl`; `candidateRowSha256` is SHA-256 of that line’s canonical JSON. Both are `null` for excluded/quarantined occurrences. `aClaimSha256` is SHA-256 of the canonical stored claim object. `Diagnostic.field` and `Diagnostic.observedType` are optional and omitted when not meaningful; they are never present as `null`. Diagnostics are sorted by `(stage, code, field ?? "", observedType ?? "")` and never change the primary outcome.

`quarantine.jsonl` contains one `QuarantineRecord` for each occurrence with `primaryOutcome: "quarantined"`:

```ts
type QuarantineRecord = DispositionBase & {
  primaryStage: string;
  primaryReason: string;
};
```

`claimId` follows the same omission rule. The record repeats the locator, A claim hash, primary stage/reason and diagnostics so quarantine can be audited without reading the full disposition file.

The B manifest contains:

```json
{
  "stage": "candidate",
  "schemaVersion": "d5-candidate-1.0.0",
  "transformationVersion": "...",
  "e2ConsumerSchemaVersion": "1.2.0",
  "aManifestSha256": "...",
  "aClaimsSha256": "...",
  "aDispatchesSha256": "...",
  "candidateRowsSha256": "...",
  "dispositionsSha256": "...",
  "quarantineSha256": "...",
  "occurrenceCount": 0,
  "candidateCount": 0,
  "excludedCount": 0,
  "quarantinedCount": 0,
  "orderingRule": "A locator ascending; canonical JSON tie-break"
}
```

The manifest has no self-referential hash. Counts and file hashes must agree with the three B data files.

---

## 4. Data lineage

```text
Postgres historical store (read-only)
  ├─ drones.data.specs[].claims[]  → A claims file
  └─ dispatches                    → A dispatches file
                                      │
                                      ▼
                    B = transform(A, transformation version)
                                      │
                    FrameRow candidates + dispositions + quarantine
                                      │
                    e2-freeze-and-draw.ts → E2 population/sample
```

**[Verifierat kodfakta]** The existing E2 CLI reads FrameRow JSONL from `--in` and hashes the exact input bytes (`scripts/e2-freeze-and-draw.ts:63-69`).

**[Verifierat kodfakta]** The Phase 3.2 sampler explicitly states that its input is a JSONL export of eligible spec attributes and that it performs no database access (`scripts/sample-historical-evaluation-set.ts:15-16`).

---

## 5. Field mappings

### 5.1 FrameRow fields

| Field                 | Required                       | Source in A                                         | Transformation                     | Missing/empty                                                                                                                                                  | Copied/derived/omitted     | Role                          | Evidence                                                                 |
| --------------------- | ------------------------------ | --------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------------- | ------------------------------------------------------------------------ |
| `sourceId`            | Yes                            | `claim.sourceId` / `dispatch.id`                    | Copy verified dispatch id          | B10 handles missing/orphan                                                                                                                                     | Copied                     | Identity, provenance          | `drone/types.ts:55-56`; `semantic-eval/validate.ts:450`                  |
| `url`                 | No                             | `dispatch.url`                                      | Copy                               | Omit                                                                                                                                                           | Copied                     | Provenance                    | `dispatch/types.ts:22`; `e2/population.ts:134`                           |
| `publishedAt`         | No in FrameRow; E2 requires it | Verified source publication timestamp from dispatch | Copy only verifierbar source time  | C1a quarantine if uncertain                                                                                                                                    | Copied                     | E2 cutoff                     | `dispatch/types.ts:25`; `e2/population.ts:112-123`                       |
| `rawKey`              | Yes                            | `spec.key`                                          | Copy                               | B1 quarantine if empty                                                                                                                                         | Copied                     | Key, family, evidence hash    | `validate.ts:451`; `frame-identity.ts:108-114`                           |
| `rawLabel`            | No                             | `spec.label`                                        | Copy                               | Omit                                                                                                                                                           | Copied                     | Family                        | `validate.ts:456`; `e2/population.ts:141,149`                            |
| `rawValue`            | No                             | `claim.raw` only                                    | Copy stored value exactly (C7)     | Absent: omit + `missing_raw_value`; present `""`: copy empty string; no fallback                                                                               | Copied                     | Evidence/example hash         | `drone/types.ts:42-43`; `frame-identity.ts:108-127`                      |
| `rawUnit`             | No                             | `claim.sourceUnit` with verified basis              | Copy verbatim (C8)                 | Absent: omit + `missing_source_unit`; empty/whitespace present: `B_quarantined` `invalid_source_unit`; invalid basis: `B_quarantined` `unverified_source_unit` | Copied                     | Resolver input, evidence hash | `drone/types.ts:27-53`; `frame-identity.ts:110`                          |
| `excerpt`             | Yes                            | `claim.evidence`, then `claim.raw`                  | Select, trim, then let E2 truncate | Quarantine `no_usable_excerpt`                                                                                                                                 | Derived from stored fields | Blind label, routing          | `audit-draw.server.ts:116-117`; `e2/validate.ts:106-114`                 |
| `contentHash`         | No                             | Dispatch hash first, lineage fallback (C9)          | Copy verified SimHash              | Omit/quarantine per C9                                                                                                                                         | Copied                     | Source cluster reporting      | `drone/types.ts:8-25`; `frame-identity.ts:129-135`                       |
| `occurrenceIndex`     | No                             | Actual stored index only if present                 | Copy; otherwise omit               | Omit                                                                                                                                                           | Copied/omitted             | E2 example id                 | `semantic-eval/types.ts:274-275`; `frame-identity.ts:122-127`            |
| `domain`              | No                             | `drone.domain`                                      | Copy                               | Omit                                                                                                                                                           | Copied                     | Context                       | `validate.ts:461`; `e2/population.ts:145`                                |
| `systemClass`         | No                             | `drone.systemClass`                                 | Copy only valid values             | Omit if absent; quarantine invalid present                                                                                                                     | Copied                     | Context/conflict              | `drone/types.ts:537-542,740-741`; `e2/population.ts:146,167-173`         |
| `subsystem`           | No                             | None                                                | Omit                               | Omit                                                                                                                                                           | Deliberately omitted       | Context                       | `e2/population.ts:147`                                                   |
| `language`            | Forbidden by E2                | Not mapped                                          | Omit                               | N/A                                                                                                                                                            | Omitted                    | Legacy                        | `e2/population.ts:84-91`                                                 |
| `declaredLanguage`    | No                             | No historical source found                          | Omit                               | Omit                                                                                                                                                           | Omitted                    | Resolver language             | `e2/population.ts:92-97`                                                 |
| `claimId`             | No                             | `claim.id`                                          | Copy when present                  | Omit                                                                                                                                                           | Copied                     | E2 example id                 | `validate.ts:467`; `frame-identity.ts:123`                               |
| `priorAnalystVerdict` | No                             | `claim.review.verdict`                              | Do not map into B                  | Omit                                                                                                                                                           | Preserved in A only        | Context in older 3.2 path     | `validate.ts:468-470`; `sampling.ts:127-130`; `e2/population.ts:128-153` |

### 5.2 E2-derived fields — not D5 FrameRow fields

`exampleId`, `sourceClusterId`, `evidenceClusterId`, `routingStratum`, `family`, `frameId`, `schemaVersion` and `origin` are computed by E2 (`e2/population.ts:125-153`, `e2/population.ts:200-202`). D5 may compute diagnostics but must not add these fields to FrameRow.

| E2-derived field    | E2 rule                                               | Evidence                                            |
| ------------------- | ----------------------------------------------------- | --------------------------------------------------- |
| `origin`            | `row.origin ?? options.defaultOrigin ?? "historical"` | `e2/population.ts:150`                              |
| `exampleId`         | `exampleIdFor(row)`                                   | `e2/population.ts:129`; `frame-identity.ts:122-127` |
| `sourceClusterId`   | `sourceClusterIdFor(row)`                             | `e2/population.ts:130`; `frame-identity.ts:129-135` |
| `evidenceClusterId` | `evidenceClusterIdFor(row)`                           | `e2/population.ts:131`; `frame-identity.ts:108-114` |
| `routingStratum`    | `e2RoutingStratum(excerpt)`                           | `e2/population.ts:138`; `e2/validate.ts:111-114`    |
| `family`            | `classifyFamily(rawKey, rawLabel)`                    | `e2/population.ts:149`; `frame-identity.ts:93-97`   |
| `frameId`           | SHA-256 of sorted example ids                         | `e2/population.ts:200-202`                          |
| `schemaVersion`     | E2 1.2.0 constant                                     | `e2/types.ts:15`; `e2/population.ts:152`            |

### 5.3 Classification predicates

**[Beslutad kontraktsregel]** These predicates are the classification engine. They reproduce the maintainer decisions without adding policy. Evaluation order is defined in section 12.2.

The predicates below are runtime-safe against JSONB values that do not match current TypeScript types. `defined` means not `undefined`; it deliberately includes `null`, so the locked C3 predicates retain their original `!== undefined` semantics. An empty string or `null` is defined but is not a non-empty string. Any helper that expects a string returns false for wrong types. A localizable claim with a malformed move marker is classified by C3 or by an explicit field-validation rule; it is not an A abort.

```ts
type UnknownValue = unknown;

type ReviewLike = {
  verdict?: UnknownValue;
  issue?: UnknownValue;
  by?: UnknownValue;
  movedTo?: UnknownValue;
  movedToDroneId?: UnknownValue;
  moveId?: UnknownValue;
};

type ClaimLike = {
  source?: UnknownValue;
  extractionEngine?: UnknownValue;
  movedFrom?: UnknownValue;
  movedFromDroneId?: UnknownValue;
  movedFromMoveId?: UnknownValue;
  review?: ReviewLike | null;
};

const isRecord = (v: UnknownValue): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const asClaimLike = (v: UnknownValue): ClaimLike | null => (isRecord(v) ? (v as ClaimLike) : null);

const asReviewLike = (v: UnknownValue): ReviewLike | undefined =>
  isRecord(v) ? (v as ReviewLike) : undefined;

const defined = (v: UnknownValue): boolean => v !== undefined;
const isString = (v: UnknownValue): v is string => typeof v === "string";
const isNonEmptyString = (v: UnknownValue): v is string => isString(v) && v.trim().length > 0;

const hasClaimMoveMarkers = (c: ClaimLike): boolean =>
  defined(c.movedFrom) || defined(c.movedFromDroneId) || defined(c.movedFromMoveId);

const hasReviewMoveMarkers = (r: ReviewLike | null | undefined): boolean =>
  r !== null &&
  r !== undefined &&
  (defined(r.movedTo) || defined(r.movedToDroneId) || defined(r.moveId));

const isAttributeMoveId = (v: UnknownValue): boolean =>
  isString(v) && v.startsWith("attribute:") && v.slice("attribute:".length).trim().length > 0;

const isSystemMoveId = (v: UnknownValue): boolean =>
  isString(v) && v.startsWith("system:") && v.slice("system:".length).trim().length > 0;

const hasUnknownMovePrefix = (v: UnknownValue): boolean =>
  defined(v) && !isAttributeMoveId(v) && !isSystemMoveId(v);

const invalidNonIdMarker = (v: UnknownValue): boolean => defined(v) && !isNonEmptyString(v);

const invalidMoveId = (v: UnknownValue): boolean =>
  defined(v) && (!isNonEmptyString(v) || hasUnknownMovePrefix(v));
```

A complete incoming claim-level move requires a non-empty `movedFrom`, a non-empty `movedFromMoveId` with an allowed prefix, and a drone marker consistent with that prefix. A complete outgoing review move requires `rejected`, `issue` of `attribute` or `system`, non-empty `movedTo` and `moveId`, and a drone marker consistent with the issue/prefix. For completeness, "absent" drone marker means strictly `=== undefined`; `null` is defined and therefore invalid, consistent with the locked C3-13/C3-14 behavior.

```ts
const completeIncomingMove = (c: ClaimLike): boolean =>
  isNonEmptyString(c.movedFrom) &&
  isNonEmptyString(c.movedFromMoveId) &&
  (isAttributeMoveId(c.movedFromMoveId)
    ? c.movedFromDroneId === undefined
    : isSystemMoveId(c.movedFromMoveId) && isNonEmptyString(c.movedFromDroneId));

const completeOutgoingMove = (r: ReviewLike | null | undefined): boolean => {
  if (r === null || r === undefined) return false;
  if (r.verdict !== "rejected") return false;
  if (r.issue !== "attribute" && r.issue !== "system") return false;
  if (!isNonEmptyString(r.movedTo) || !isNonEmptyString(r.moveId)) return false;
  return r.issue === "attribute"
    ? isAttributeMoveId(r.moveId) && r.movedToDroneId === undefined
    : isSystemMoveId(r.moveId) && isNonEmptyString(r.movedToDroneId);
};
```

#### C3 predicates

```ts
const c3 = (c: ClaimLike): Record<string, boolean> => {
  const r = asReviewLike(c.review);
  return {
    "C3-1": defined(c.movedFrom) !== defined(c.movedFromMoveId),
    "C3-2": defined(c.movedFromDroneId) && (!defined(c.movedFrom) || !defined(c.movedFromMoveId)),
    "C3-3": hasClaimMoveMarkers(c) && c.extractionEngine !== "analyst",
    "C3-4": hasClaimMoveMarkers(c) && r?.verdict !== "confirmed",
    "C3-5": hasReviewMoveMarkers(r) && r?.verdict !== "rejected",
    "C3-6":
      r?.issue === "attribute" && (!isNonEmptyString(r.movedTo) || !isNonEmptyString(r.moveId)),
    "C3-7":
      r?.issue === "system" &&
      (!isNonEmptyString(r.movedTo) ||
        !isNonEmptyString(r.moveId) ||
        !isNonEmptyString(r.movedToDroneId)),
    "C3-8": r?.issue === "attribute" && defined(r.movedToDroneId),
    "C3-9":
      r?.verdict === "rejected" &&
      r.issue !== "value" &&
      r.issue !== "unit" &&
      r.issue !== "system" &&
      r.issue !== "attribute",
    "C3-10": r?.verdict === "confirmed" && r.issue !== undefined,
    "C3-11":
      r?.verdict === "rejected" &&
      (r.issue === "value" || r.issue === "unit") &&
      (hasClaimMoveMarkers(c) || hasReviewMoveMarkers(r)),
    "C3-12": invalidMoveId(c.movedFromMoveId) || invalidMoveId(r?.moveId),
    "C3-13":
      (isAttributeMoveId(c.movedFromMoveId) && defined(c.movedFromDroneId)) ||
      (isSystemMoveId(c.movedFromMoveId) && !defined(c.movedFromDroneId)),
    "C3-14":
      (isAttributeMoveId(r?.moveId) && defined(r.movedToDroneId)) ||
      (isSystemMoveId(r?.moveId) && !defined(r.movedToDroneId)),
    "C3-15": completeIncomingMove(c) && completeOutgoingMove(r),
  };
};

const anyC3 = (c: ClaimLike): boolean => Object.values(c3(c)).some(Boolean);
```

**[Beslutad kontraktsregel]** If several C3 predicates match, all matching diagnostics are preserved. C3-15 matches only a complete chain with two valid move sets; incomplete or invalid move markers keep their ordinary C3 diagnostics and are not labelled `chained_move_unsupported`. When C3-15 matches, `chained_move_unsupported` must be preserved explicitly even if another C3 predicate also matches. A C3 match produces exactly one primary disposition: `B_quarantined`.

#### C2a, C2b, C2c and C15 predicates

```ts
const c2a = (c: ClaimLike): boolean => {
  const r = asReviewLike(c.review);
  return (
    c.source === "Analyst" &&
    c.extractionEngine === "analyst" &&
    r?.verdict === "confirmed" &&
    r.issue === undefined &&
    !hasClaimMoveMarkers(c) &&
    !hasReviewMoveMarkers(r) &&
    !anyC3(c)
  );
};

const c2b = (c: ClaimLike): boolean => {
  const r = asReviewLike(c.review);
  return completeOutgoingMove(r) && r.by === "analyst" && !hasClaimMoveMarkers(c) && !anyC3(c);
};

const c2c = (c: ClaimLike): boolean => {
  const r = asReviewLike(c.review);
  return (
    c.extractionEngine === "analyst" &&
    r?.verdict === "confirmed" &&
    r.issue === undefined &&
    completeIncomingMove(c) &&
    !hasReviewMoveMarkers(r) &&
    !anyC3(c)
  );
};

const c15 = (c: ClaimLike): boolean => {
  const r = asReviewLike(c.review);
  return (
    r?.verdict === "rejected" &&
    (r.issue === "value" || r.issue === "unit") &&
    r.by === "analyst" &&
    !hasClaimMoveMarkers(c) &&
    !hasReviewMoveMarkers(r) &&
    !anyC3(c)
  );
};
```

`asClaimLike(c)` is called before classification. A claim value that is not a non-array object causes A structural failure; no C3/C2 predicate is evaluated on it. `asReviewLike(c.review)` maps a non-object review to `undefined`, so predicates never read properties from a primitive. `invalidNonIdMarker` is not part of C3-12: it is used only by the field-validation rule that quarantines a localizable claim with a malformed non-ID move marker. Such a claim is not an A abort and is not assigned a new C3 policy code.

`anyC3(c)` is true when any value in `c3(c)` is true. Move IDs require a non-empty body after `attribute:` or `system:`; a bare prefix is not a valid move ID. `review.by` is deliberately absent from C2a and C2c: it was not part of the approved predicates for those classes. It remains required in C2b and C15 where it was explicitly decided. `source` is not part of C2c.

**[Beslutad kontraktsregel]** C2c is a classification, not a final accounting disposition. A C2c match continues through B10, C1a, C13, C7/C8/C9 and B1 before a `B_candidate` can be assigned.

### 5.4 Exact field validation rules

**[Verified / decided null semantics]** In the rules below, "absent" means the property is missing. `null` is not absent; it is an invalid present value unless the rule explicitly says otherwise. An empty string is present. An empty string is invalid only where the rule requires a non-empty string. Wrong JSONB types are invalid present values.

**[Beslutad kontraktsregel — C7]** If `claim.raw` exists, `FrameRow.rawValue` is its stored value copied exactly, including `""`. If `claim.raw` is absent, `rawValue` is omitted and `missing_raw_value` is recorded as a secondary diagnostic. Missing `raw` does not by itself quarantine the occurrence. No fallback to `String(claim.value)` or `claim.normalized` is allowed.

**[Beslutad kontraktsregel — field validation, not a C3 policy]** A localizable claim with any defined non-ID move marker (`movedFrom`, `movedFromDroneId`, `review.movedTo`, `review.movedToDroneId`) that is `null`, wrong-typed, empty or whitespace-only receives `B_quarantined` with `invalid_move_marker`. This rule runs after classifier evaluation and does not redefine C3-1 … C3-15.

**[Beslutad kontraktsregel — field validation, not a C3 policy]** A present `review` value that is not a non-array object, including a primitive or `null`, receives `B_quarantined` with `invalid_review_structure`. The original A value is preserved. `asReviewLike` maps such a value to `undefined` only to keep predicate evaluation runtime-safe; no synthetic review object is created and no C2/C3/C15 predicate may use the mapped value as if it were a valid review.

**[Beslutad kontraktsregel — C7 field validation]** If `claim.raw` is present but not a string, the occurrence receives `B_quarantined` with `invalid_raw_value`. No conversion or fallback is applied. A present empty string remains valid and is copied as `""`.

**[Beslutad kontraktsregel — C4]** If the stored claim object carries an extra JSONB property `occurrenceIndex`, it must satisfy `Number.isSafeInteger(value) && value >= 0`. A present invalid value, including `null` or a wrong type, gives `B_quarantined` with `invalid_occurrence_index`. An absent property is omitted and E2 applies its existing `occurrenceIndex ?? 0` default. No synthetic index is created from `specIndex` or `claimIndex`.

**[Beslutad kontraktsregel — C5]** The only accepted `systemClass` values are `platform`, `family`, `complex`, `subsystem`, `effector` and `payload_ew`. An exact accepted value is copied verbatim. An absent property is omitted. `null`, an empty string, whitespace-only text, a wrong JSONB type or another present value gives `B_quarantined` with `invalid_system_class`.

**[Beslutad kontraktsregel — C8]** `rawUnit` is copied only when `claim.sourceUnit` is a non-empty string and `claim.sourceUnitBasis` is exactly `value_text` or `quote`. A missing `sourceUnit` property is omitted with secondary diagnostic `missing_source_unit`. `null`, an empty or whitespace-only string, or a wrong JSONB type gives `B_quarantined` with `invalid_source_unit`. A present `sourceUnit` with missing, `null`, `extractor_unverified`, `conflict`, `unknown`, wrong-type or otherwise invalid basis gives `B_quarantined` with `unverified_source_unit`. No unit is reconstructed from `claim.raw`, `claim.evidence`, `claim.normalized`, `spec.unit` or any parser.

---

## 6. Identity and locator model

**[Beslutad kontraktsregel — C4 A+C]**

| Concept                         | Definition                                                             |
| ------------------------------- | ---------------------------------------------------------------------- |
| Storage locator                 | `(droneId, specIndex, claimIndex)`; traceability back to A only        |
| `claim.id`                      | Stored claim identity, when present                                    |
| Original claim-array occurrence | Position in the stored array, preserved in A                           |
| `occurrenceIndex`               | Copied only if genuinely stored; otherwise omitted                     |
| `sourceId`                      | Verified RawDispatch id, mapped from `claim.sourceId`                  |
| `exampleId`                     | E2-derived hash using `claimId ?? sourceId` and `occurrenceIndex ?? 0` |
| Evidence identity               | `evidenceClusterIdFor`, normalized excerpt/key/value/unit only         |
| Text similarity                 | SimHash; signal only, never identity                                   |

**[Verifierat kodfakta]** `exampleIdFor` uses `${claimId ?? sourceId}#${occurrenceIndex ?? 0}`, source, rawKey, rawValue and evidence hash (`src/entities/normalization/semantic-eval/frame-identity.ts:122-127`). Evidence hash uses normalized excerpt, key, value and unit (`:108-114`).

**[Beslutad kontraktsregel]** Synthetic occurrence indices are forbidden. Collisions are preserved and traced through A locators. E2 identity and dedupe logic remain unchanged.

---

## 7. Timestamp and cutoff semantics

### C1a — publication timestamp provenance

**[Beslutad kontraktsregel — C1a, alternative 3]**

- Only verifierbar source publication time may be used as `FrameRow.publishedAt`.
- `claim.date` is never a substitute.
- `dispatch.createdAt` and `dispatch.processedAt` are never substitutes.
- Uncertain provenance yields `B_quarantined` before C13.
- No implicit fallback or estimation is allowed.

**[Verifierat kodfakta]** `claim.date` is assigned at merge time (`src/entities/drone/spec-engine.ts:115-122`). X/Jina collection uses `new Date().toISOString()` as post date (`src/shared/infra/sources/fetch-posts.ts:286-304`). RSS reads `pubDate`, `published` or `updated` (`src/shared/infra/sources/fetch-posts.ts:100-113`); `updated` cannot automatically be treated as original publication time.

**[Verified repository fact]** The adapter stores a generic post `date` (`src/shared/infra/sources/fetch-posts.ts:7-12`); the RSS path chooses among `pubDate`, `published` and `updated` (`src/shared/infra/sources/fetch-posts.ts:100-113`); RawDispatch stores only the resulting `publishedAt` (`src/entities/dispatch/types.ts:25`). A does not contain a field naming which raw date was selected.

**[Verified repository fact]** The RSS parser uses one regular expression matching `<pubDate|published|updated>` and takes the first matching element in XML document order; it is not a priority-ordered fallback chain (`src/shared/infra/sources/fetch-posts.ts:105`). RawDispatch stores only the selected value as `publishedAt` (`src/entities/dispatch/types.ts:25`) and does not store which element was selected.

**[Beslutad kontraktsregel — C1a operativ proveniensregel]** Because A cannot show the selected RSS element, a known adapter version is insufficient when that adapter may choose among multiple date semantics per post. B may accept `publishedAt` only when the transformation version's register proves the semantics of the specific value from A-visible evidence. For the current RSS path, no such per-row proof exists in A; RSS rows therefore receive C1a quarantine unless a separately versioned, per-row provenance field is present in A. X/Jina collection time is always quarantined.

| A evidence                                                                                                | Register proof                                       | B treatment                            |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------- |
| Source identity plus an implementation proof that the adapter wrote only verified source-publication time | Positive, versioned proof for that source and period | Accept `publishedAt`                   |
| RSS path using one regex over `pubDate`, `published` and `updated`, with no per-row selector in A         | None possible from A alone                           | C1a quarantine                         |
| `updated` selected or possibly selected                                                                   | No automatic approval                                | C1a quarantine                         |
| X/Jina generated collection time                                                                          | None accepted                                        | C1a quarantine; never publication time |
| Unknown source, unknown adapter version, or no positive proof                                             | None                                                 | C1a quarantine                         |

**[Beslutad kontraktsregel]** A register entry that merely says an adapter "can use `pubDate`" is not sufficient. Absent, ambiguous or partially verified provenance is fail-closed. No fallback to `claim.date`, `createdAt` or `processedAt` is allowed. This conservatism is required by C12: A is a stored-value snapshot, not original network material.

### C1b — cutoff value and authority

**[Beslutad kontraktsregel — C1b, alternative 1]**

- Cutoff remains `2026-11-01T00:00:00Z` (`FRAME_CUTOFF`).
- `--cutoff` remains an existing technical override; it is not a newly approved policy value.
- At build time, explicit `--cutoff` wins; otherwise CLI default is used.
- For a frozen artifact, `population-manifest.json.cutoff` is authoritative.
- ISO-8601 with explicit timezone is required; UTC normalization is required before manifest storage and hashing.

**[Verifierat kodfakta]** Default and flag are in `scripts/e2-freeze-and-draw.ts:32-40` och `scripts/e2-freeze-and-draw.ts:66-69`; constant in `src/entities/normalization/semantic-eval/types.ts:65`; manifest field in `e2/types.ts:129`; ISO validation in `e2/validate.ts:339`.

**[Beslutad kontraktsregel]** A changed cutoff produces a distinct population manifest because cutoff is recorded in the manifest. Population rows, `frameId`, `populationRowsSha256`, counts and exclusion counts change only if retained membership changes. `E2_SCHEMA_VERSION` does not change merely because cutoff changes.

---

## 8. Join and status policy

### 8.1 B10 — reference integrity

**[Verifierat kodfakta]** `SpecClaim.sourceId` is documented as RawDispatch id (`src/entities/drone/types.ts:55-56`) and used as such by the audit join (`src/shared/infra/postgres/audit-repo-report.server.ts:38`) and pipeline provenance (`src/shared/infra/ingest/process-pending.ts:123-129`).

**[Beslutad kontraktsregel]** The verified mapping is `FrameRow.sourceId = SpecClaim.sourceId = RawDispatch.id`. B10 owns missing, orphan and invalid references. C2a is an explicit precedence exception: a C2a claim is excluded before B10 and is not additionally counted as a B10 failure.

### 8.2 C13 — dispatch status

**[Beslutad kontraktsregel — C13, alternative B]**

| Status       | Primary disposition            | Reason                    |
| ------------ | ------------------------------ | ------------------------- |
| `processed`  | Continues toward `B_candidate` | No status-based exclusion |
| `pending`    | `B_quarantined`                | `dispatch_status_pending` |
| `irrelevant` | `B_excluded`                   | `dispatch_irrelevant`     |
| `failed`     | `B_quarantined`                | `dispatch_failed`         |
| `duplicate`  | `B_excluded`                   | `dispatch_duplicate`      |

**[Verifierat kodfakta]** Status values are defined in `src/entities/dispatch/types.ts:5-14`; creation paths in `collect.ts:60-85`, `process-pending.ts:103-146,213-219` and `requeue.ts:22-46`. `duplicateOf` is preserved as a stub relationship (`dispatch/types.ts:40-41`; `dispatch-repository.ts:55-79`).

**[Beslutad kontraktsregel]** C13 uses current status in the A snapshot. No status history is reconstructed. Failed/unresolved `duplicateOf` is secondary diagnostics only and does not change the primary C13 disposition.

### 8.3 E2 responsibilities not moved into B

**[Verifierat kodfakta]** E2 retains `conflicting_evidence_metadata`, `duplicate_evidence` and `duplicate_example_id` (`src/entities/normalization/semantic-eval/e2/population.ts:163-193`).

---

## 9. Excerpt rules

**[Beslutad kontraktsregel]** Canonical excerpt selection:

1. `claim.evidence` if usable.
2. Else `claim.raw` if usable.
3. Else quarantine `no_usable_excerpt`.

Whitespace-only values are empty. Trimming occurs before selection. No dispatch-text fallback is allowed. No normalization beyond trimming is permitted. Original fields remain available in A.

**[Verifierat kodfakta]** The audit precedent is `evidence?.trim() || raw?.trim() || null` (`src/shared/infra/verification/audit-draw.server.ts:116-117`). E2 stores at most 300 characters, keeping 299 plus an ellipsis when longer (`src/entities/normalization/semantic-eval/e2/validate.ts:106-109`) and computes routing with the pre-D0 rule on that stored excerpt (`:111-114`).

**[Beslutad kontraktsregel]** There is no routing hash. Evidence clustering and routing-stratum classification are separate E2 operations.

---

## 10. Deduplication ownership

| Stage     | Responsibility                                          |
| --------- | ------------------------------------------------------- |
| A         | No deduplication of claims or dispatches                |
| B         | No post-level deduplication (C10 Postpone)              |
| E2 step b | Existing evidence-cluster dedupe and conflict exclusion |

**[Verifierat kodfakta]** `evidenceClusterIdFor` hashes normalized excerpt, key, value and unit (`frame-identity.ts:108-114`); E2 excludes conflicts and duplicate evidence (`e2/population.ts:163-193`). SimHash has a documented 10-bit tolerance (`src/entities/dispatch/simhash.ts:28-44`) and is not an exact text hash.

**[Uppskjuten funktion]** Phase 3 post-level deduplication with SimHash plus text hash remains unimplemented. A future reopening requires a verifierbar dispatch-level text hash, deterministic representative selection, protection against false merges, complete accounting and a C13 consistency check.

---

## 11. Hash and manifest specification

**[Verifierat kodfakta]** Records are serialized by `canonicalJson` with recursively sorted keys; `toJsonl` emits compact JSON per line with a trailing newline (`src/entities/normalization/semantic-eval/validate.ts:539-557`). `sha256Hex` is a pure UTF-8 SHA-256 implementation (`src/entities/normalization/sha256.ts:27-88`).

**[Beslutad kontraktsregel]**

- Hash exact UTF-8 bytes of each JSONL file.
- Use LF newlines and a trailing LF only for non-empty files; an empty JSONL file is exactly zero bytes.
- Record canonical ordering in the manifest.
- Manifest hash is SHA-256 of canonical JSON excluding the self-reference.
- Snapshot metadata (counts, max timestamps, ordered-id hashes) is descriptive, not proof of completeness.
- No manifest contains its own hash.

**[Verifierat kodfakta]** E2 computes manifest hash via `e2ManifestHash` (`e2/validate.ts:116-118`) and stores it in the following stage’s manifest, e.g. `E2SampleManifest.populationManifestSha256` (`e2/types.ts:157`; `e2/draw.ts:63`; `e2/validate.ts:640-641`). `E2EvaluationManifest.populationManifestSha256` is a different field: SHA-256 of the exact population-manifest file text (`e2/types.ts:205`; `e2/evaluation.ts:478,551`).

### Hash meanings

| Hash                    | Proves                                 | Does not prove                         |
| ----------------------- | -------------------------------------- | -------------------------------------- |
| A/B JSONL SHA-256       | Byte identity of the exported file     | DB completeness or source authenticity |
| Canonical manifest hash | Internal manifest integrity            | Snapshot completeness                  |
| Dispatch `contentHash`  | Approximate SimHash of stored text     | Exact text identity                    |
| Evidence-cluster hash   | Same normalized excerpt/key/value/unit | Same source or claim identity          |
| Example id hash         | Same E2 identity inputs                | Correctness of those inputs            |
| Source-cluster hash     | Same dispatch hash or proxy            | Population membership                  |

**[Beslutad kontraktsregel — C9]** A valid hash value must match exactly `^[0-9a-f]{16}$`: 16 lowercase hexadecimal characters. No trimming, upper/lower-case conversion or other normalization is allowed. D5 never computes a new SimHash from claim raw text, evidence or dispatch text.

| Case                                                                                           | Primary disposition / mapping                                             |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Dispatch hash and lineage hash present, valid, equal                                           | Copy dispatch hash                                                        |
| Dispatch hash present and valid; lineage absent                                                | Copy dispatch hash                                                        |
| Dispatch hash absent; lineage hash present and valid                                           | Copy lineage hash with secondary diagnostic `content_hash_source_lineage` |
| Both absent                                                                                    | Omit `FrameRow.contentHash`; secondary diagnostic `missing_content_hash`  |
| Both present, valid, different                                                                 | `B_quarantined`, `content_hash_conflict`                                  |
| Any present value outside the regex, including whitespace but excluding empty-string-as-absent | `B_quarantined`, `invalid_content_hash`                                   |
| Algorithm version for a present value cannot be verified                                       | `B_quarantined`, `content_hash_version_unverified`                        |

**[Beslutad kontraktsregel — final C9 decision]** An empty string is treated as an absent value. A value with surrounding whitespace is not trimmed and is invalid unless it is empty. Dispatch hash has priority; lineage is fallback only. This is the final registered C9 rule; earlier discussion of a narrower empty-string interpretation is superseded by that decision.

**[Verified repository fact]** Neither `RawDispatch.contentHash` nor `ClaimLineage.contentHash` stores an algorithm version.

**[Beslutad kontraktsregel — C9 algoritmversionsregister]** The transformation version includes a hash-producer register. It maps the A-visible producer identity (`sourceId`/`sourceName`), the hash field source (dispatch or lineage), the relevant period and the algorithm implementation/commit or tag to a named SimHash version. A hash value is accepted only when a matching register entry can be established. A missing, ambiguous or unverifiable register entry gives `B_quarantined` with `content_hash_version_unverified`. The hash string alone never proves its algorithm version.

---

## 12. Accounting and reason codes

### 12.1 Invariant

**[Beslutad kontraktsregel]** For a completed build:

`N_A = N_B_candidates + N_B_excluded + N_B_quarantined`

A structural abort is outside the invariant because no completed B build exists.

### 12.2 Disposition precedence

**[Beslutad kontraktsregel]** Primary disposition and diagnostic collection are separate operations.

1. **Primary disposition:** select the first matching stage in the table below. That stage supplies exactly one `primaryOutcome` and `primaryReason`.
2. **Diagnostic sweep:** evaluate every applicable predicate and field rule on the localizable occurrence, independently of the primary stage. Record all matches in `diagnostics`, sorted by `(stage, code, field)`. Diagnostic matches never change the primary outcome.

| Order | Stage                                  | Kind                                 | Outcome                                                                                       |
| ----- | -------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| 0     | A structural integrity                 | Build gate                           | Abort only if the occurrence cannot be localized or its required parent projection is invalid |
| 1     | C3                                     | Final classification and disposition | `B_quarantined`                                                                               |
| 2     | C2c                                    | Classification only                  | Continue; no final disposition                                                                |
| 3     | C2b                                    | Final classification and disposition | `B_excluded`, `analyst_moved_original`                                                        |
| 4     | C2a                                    | Final classification and disposition | `B_excluded`, `analyst_claim`                                                                 |
| 5     | C15                                    | Final classification and disposition | `B_excluded`, `analyst_rejected_value` or `analyst_rejected_unit`                             |
| 6     | B10                                    | Final disposition on failure         | `B_quarantined`                                                                               |
| 7     | C1a publication provenance             | Final disposition on failure         | `B_quarantined` if uncertain                                                                  |
| 8     | C13 status                             | Final disposition                    | C13 reason code                                                                               |
| 9     | C4 `occurrenceIndex` validation        | Final disposition on failure         | `B_quarantined`, `invalid_occurrence_index`                                                   |
| 10    | C5 `systemClass` validation            | Final disposition on failure         | `B_quarantined`, `invalid_system_class`                                                       |
| 11    | Invalid `review` structure             | Final disposition on failure         | `B_quarantined`, `invalid_review_structure`                                                   |
| 12    | Invalid non-ID move marker             | Final disposition on failure         | `B_quarantined`, `invalid_move_marker`                                                        |
| 13    | C7 `rawValue` type validation          | Final disposition on failure         | `B_quarantined`, `invalid_raw_value`                                                          |
| 14    | C7 missing `raw`                       | Diagnostic only                      | Omit `rawValue`, `missing_raw_value`                                                          |
| 15    | C8 `rawUnit` mapping                   | Omission or final disposition        | Omit + `missing_source_unit`, or `B_quarantined`                                              |
| 16    | C9 `contentHash` mapping               | Omission or final disposition        | Per section 11                                                                                |
| 17    | B1 remaining FrameRow representability | Final disposition on failure         | `B_quarantined`                                                                               |
| 18    | All checks passed                      | Final disposition                    | `B_candidate`                                                                                 |

**[Beslutad kontraktsregel]** There is no separate "other maintainer policy" stage: all maintainer decisions are represented above. Within C3, every matching predicate is recorded as a diagnostic. The primary C3 reason is `chained_move_unsupported` when C3-15 matches; otherwise it is the lowest-numbered matching C3 predicate. This preserves C3-15 explicitly without hiding other C3 diagnostics.

### 12.3 Reason codes

**[Beslutad kontraktsregel]** Operational primary reason codes:

- `analyst_claim` (C2a)
- `analyst_moved_original` (C2b)
- `analyst_rejected_value`, `analyst_rejected_unit` (C15)
- `dispatch_status_pending`, `dispatch_failed`, `dispatch_irrelevant`, `dispatch_duplicate` (C13)
- `missing_source_dispatch_reference`, `orphan_dispatch_reference`, `invalid_source_reference` (B10)
- A-level structural corruption of a dispatch is a build abort, not a B10 quarantine; it is recorded with an A-structural-corruption reason and does not enter B accounting
- `chained_move_unsupported` and C3-1 … C3-15 identifiers
- `invalid_occurrence_index`, `invalid_system_class`, `invalid_review_structure`, `invalid_move_marker`, `invalid_raw_value`, `invalid_source_unit`, `unverified_source_unit`
- `invalid_content_hash`, `content_hash_conflict`, `content_hash_version_unverified`
- `empty_raw_key_frame`, `empty_excerpt_frame`, `invalid_published_at_frame`, `no_usable_excerpt`

**[Beslutad kontraktsregel]** Operational secondary diagnostics include `missing_raw_value`, `missing_source_unit`, `normalized_unit_not_source_unit`, `attribute_unit_not_source_unit`, `missing_content_hash`, `content_hash_source_lineage`, analyst-move markers, move IDs, review fields and A locators. Secondary diagnostics never create extra primary dispositions.

**[Historisk, inte operativ]** `unresolved_value_unit_rejection_policy` belonged to the pre-C15 fail-closed discussion. It is not an operational primary disposition or diagnostic after C15; C15 uses `analyst_rejected_value` and `analyst_rejected_unit`.

---

## 13. Malformed-record behavior

**[Beslutad kontraktsregel]**

- A aborts on structurally corrupt dispatch records: non-object documents, missing/non-string `id`, duplicate `id`, wrong primitive types for required fields, invalid status, or JSONB stored as a JSON string.
- A aborts only when an A occurrence cannot be localized or its required parent projection is invalid: a claim value that is not a non-array object, a `specs` or `claims` value that is not an array, a `spec` that cannot be read as an object, or a SpecAttribute lacking the required `discoveredBy`.
- A localizable claim with malformed field values is not an A abort. It is classified by C3 where a locked predicate matches, or quarantined by the explicit field-validation rule: `invalid_move_marker` for malformed move markers and `invalid_review_structure` for a present non-object `review`.
- Empty strings are not universally structural errors. They are valid stored values for fields whose rules explicitly preserve them, such as `raw: ""`.
- A wrong-typed or empty `claim.sourceId` remains a B10 reference failure, not A corruption: it produces `B_quarantined` with `invalid_source_reference`.
- B may quarantine only valid, locatable A records.
- B never repairs, coerces or silently omits malformed data.
- Structural corruption of A fails verification rather than becoming an ordinary quarantine.

**[Verifierat kodfakta]** The double-encoded JSONB defect and migration 022 repair are pinned by `src/test/malformed-documents.test.ts:7-52`.

---

## 14. Seed registration

**[Beslutad kontraktsregel — C11]**

- Seed string: `drone-intel-hub-e2-v1`.
- Format: versionsbundet, läsbart strängvärde.
- Omfattning: fast per E2-version.
- Samma seed används för ny population inom E2-v1 och vid replay.
- Ny E2-version kräver nytt förhandsregistrerat seed.
- Seedet registreras i `docs/semantic-resolver-v1.3.0-e2-sampling-design.md` i en commit före A-exporten.
- Körningen får seed via `--seed`.
- `E2SampleManifest.seed` innehåller exakt samma värde.
- Verifiering kontrollerar dokumentcommit, körningsvärde, manifest och reproducerad draw.

**[Verifierat kodfakta]** Seed requirement is documented in `docs/semantic-resolver-v1.3.0-e2-sampling-design.md:232-246` and remains listed as open in `docs/semantic-resolver-v1.3.0-plan.md:874`.

**[Uppskjuten funktion]** Seed commit has not been made. A-export is blocked until it exists.

---

## 15. Command boundaries

**[Beslutad kontraktsregel]** Three separate operations are planned; none is implemented by this document:

- **d5-export.ts** — only database-reading command; read-only repeatable-read transaction; produces A only.
- **d5-transform.ts** — reads A only; no database imports or connection; produces B only.
- **d5-verify.ts** — reads A and B only, reruns transformation into temporary output, compares exact bytes, verifies hashes/order/schema/accounting; no source mutation.

**[Verifierat kodfakta]** Raw DB imports are lint-restricted (`eslint-rules/index.js:296-359`; `eslint.config.js:26,43`). A documented inline disable precedent exists in `scripts/rename-legacy-system-ids.ts:18-21`. Semantic-eval purity is pinned by `src/test/semantic-registry-isolated.test.ts:950-958`.

**[Beslutad kontraktsregel]** Planned script names are written without backticks in this document so that docs-path validation does not treat them as missing paths.

---

## 16. Verification requirements

### Static tests with synthetic A fixtures

- A snapshot referential integrity.
- Byte-identical repeated export from an unchanged snapshot.
- Deterministic B replay.
- Per-occurrence B accounting.
- B-to-A locator traceability.
- C3 predicates C3-1 … C3-15.
- C2a/C2b/C2c matrices, including analyst chain moves.
- C1a timestamp matrix and UTC normalization.
- C7 rawValue matrix.
- C8 sourceUnit basis matrix.
- C9 content-hash precedence/conflict matrix.
- C13 status matrix.
- C15 value/unit matrix.
- Prefix consistency for attribute/system moves.
- A chained move with `null` drone markers in both attribute moves: C3-13 and C3-14 match, C3-15 does not, and no `chained_move_unsupported` primary reason is assigned.
- A present primitive or `null` review with otherwise valid candidate fields: `B_quarantined` with `invalid_review_structure`.
- A `review.issue` object with a hostile `toString`: C3-9 matches without invoking conversion and the build does not throw.
- B disposition serialization for a missing `claimId`, a candidate with `primaryReason: null`, and diagnostics with omitted `field`/`observedType`.
- A manifest count and hash invariants, including a truncated dispatch export failing verification.
- Empty B JSONL files are zero bytes; non-empty files end with a single LF.
- Deterministic JSONL ordering and serialization.
- Exact SHA-256 over written bytes.
- No DB access from transform or verify.
- No detector or resolver dependency contamination.

### Checks requiring a real D5 export

- Read-only database behavior.
- Repeatable-read snapshot behavior.
- Real population accounting.
- Actual status distributions.
- Deterministic transformation on real bytes.
- Independent review of generated A/B artifacts.

**[Beslutad kontraktsregel]** No D5 fixture, export, transformation or acceptance test has been implemented or run. Documentation checks (`docs-paths` and Prettier) have been run; they do not test D5 contract behavior.

---

## 17. Independent review checklist

An independent reviewer, not the implementer, must inspect implementation and generated artifacts:

- read-only database access and no write path;
- repeatable-read snapshot boundary;
- no hidden database access in transform or verify;
- no resolver, detector or unapproved detector-derived language input;
- complete claim occurrence accounting;
- identity/locator correctness and no synthetic permanent identities;
- join correctness and B10/C2a precedence;
- timestamp provenance and UTC normalization;
- excerpt selection/truncation and no dispatch-text fallback;
- deduplication boundary and postponed C10 function;
- hash and manifest integrity with no self-reference;
- deterministic ordering and byte-identical replay;
- no mutation of frozen E2 artifacts or Phase 3.2 fixtures;
- no production behavior changes;
- seed commit precedes A export;
- all reason codes and secondary diagnostics trace to A.

**[Beslutad kontraktsregel]** Independent contract review is the next gate after document creation. Implementation is not authorized by that review alone.

---

## 18. Open decisions requiring user approval — closed decision register

**[Beslutad kontraktsregel]** All maintainer decisions C1a–C15 are closed. No policy decision remains open.

| ID  | Decision                                                                              |
| --- | ------------------------------------------------------------------------------------- |
| C1a | Alternative 3 — no eligibility with uncertain timestamp provenance                    |
| C1b | Alternative 1 — retain E2 default cutoff 2026-11-01T00:00:00Z                         |
| C2a | Exclude standalone analyst-created claims                                             |
| C2b | Exclude original claim after analyst move                                             |
| C2c | Include complete valid filed claims, subject to later checks                          |
| C3  | C3-1 … C3-15 approved; C3 before C2; all C3 to `B_quarantined`                        |
| C4  | A+C — copy actual occurrence index, otherwise omit; preserve collisions via A locator |
| C5  | Copy only valid `Drone.systemClass`; invalid present value quarantines                |
| C6  | Always omit `FrameRow.subsystem`                                                      |
| C7  | Copy only stored `claim.raw`; no `String(value)` fallback                             |
| C8  | Copy only verified `claim.sourceUnit`; no reconstruction                              |
| C9  | Dispatch hash first, lineage fallback, conflict quarantines                           |
| C10 | Postpone post-level deduplication                                                     |
| C11 | Fixed seed per E2 version: `drone-intel-hub-e2-v1`                                    |
| C12 | Accept A as stored database snapshot, not original source bytes                       |
| C13 | Alternative B — cautious dispatch-status policy                                       |
| C14 | Alternative A — chained moves are `chained_move_unsupported` → C3                     |
| C15 | Exclude rejected value/unit claims with distinct reason codes                         |

**[Uppskjuten funktion]** The following remain deferred, not open policy decisions:

- implementation and acceptance tests;
- seed pre-registration commit;
- A export and B generation;
- independent contract review;
- Phase 3 post-level deduplication;
- production prevention of chained analyst moves;
- E2 freeze, draw and evaluation.

**Final status:** documentation revised; awaiting renewed independent contract review. No implementation or export is approved.
