/**
 * D5 contract acceptance tests. Synthetic rows only: no database, no export, no E2 operation.
 * Covers the frozen A/B schemas, the C1a–C15 predicates, field mappings, diagnostics separation,
 * manifests, deterministic ordering and the two implementation findings (ID hashing, ordering).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAFiles,
  byCodeUnits,
  canonicalJson,
  checkTableIdentity,
  hashBytes,
  hashCanon,
  hashIdList,
  hashText,
  readAFiles,
  readBFiles,
  toJsonl,
  writeAFiles,
  writeBFiles,
  type AFiles,
} from "../../scripts/lib/d5-shared";
import { transformA } from "../../scripts/lib/d5-transform";
import {
  FAIL_CLOSED_PROFILE,
  transformationVersion,
  validateBManifest,
  validateDisposition,
  validateQuarantineRecord,
  type D5Profile,
  type Disposition,
} from "../../scripts/lib/d5-types";
import { verifyD5 } from "../../scripts/lib/d5-verify";

type Obj = Record<string, unknown>;

const ACCEPT: D5Profile = {
  version: "test-accept-v1",
  publicationProvenance: { "src-1": "proof-publication-v1" },
  hashProducers: { "src-1:dispatch": "simhash-v1", "src-1:lineage": "simhash-v1" },
};
const ACCEPT_NO_HASH: D5Profile = {
  version: "test-accept-no-hash-v1",
  publicationProvenance: { "src-1": "proof-publication-v1" },
  hashProducers: {},
};

function dispatchRow(overrides: Obj = {}): Obj {
  return {
    id: "src-1",
    sourceId: "src-1",
    sourceName: "Example News",
    externalId: "e1",
    url: "https://example.test/a",
    text: "The system has a range of 100 km.",
    publishedAt: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    status: "processed",
    ...overrides,
  };
}

function claimRow(overrides: Obj = {}): Obj {
  return {
    id: "c1",
    value: 100,
    raw: "100 km",
    evidence: "The range is 100 km.",
    source: "External",
    sourceId: "src-1",
    extractionEngine: "extractor",
    date: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function droneRow(claims: unknown[], overrides: Obj = {}): Obj {
  return {
    id: "drone-a",
    domain: "Air",
    systemClass: "platform",
    specs: [
      {
        key: "range.max",
        label: "Range",
        unit: "km",
        discoveredBy: "ai",
        claims,
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeA(drones: unknown[], dispatches: unknown[]): AFiles {
  return buildAFiles({
    drones,
    dispatches,
    dispatchVerificationCount: dispatches.length,
  });
}

function one(claim: Obj, overrides: Obj = {}, profile: D5Profile = ACCEPT) {
  const a = makeA([droneRow([claim], overrides)], [dispatchRow()]);
  const b = transformA(a, profile);
  return { a, b, row: b.candidateRows[0], disposition: b.dispositions[0] as Disposition };
}

const reasons = (b: ReturnType<typeof transformA>) =>
  b.dispositions.map((d) => `${d.primaryOutcome}:${d.primaryStage}:${d.primaryReason}`);

describe("D5 A snapshot", () => {
  it("emits one occurrence envelope with preserved parent projection and storage locators", () => {
    const a = makeA([droneRow([claimRow()])], [dispatchRow()]);
    expect(a.envelopes).toHaveLength(1);
    const e = a.envelopes[0]!;
    expect(e.schemaVersion).toBe("d5-raw-1.0.0");
    expect(e.recordType).toBe("claimOccurrence");
    expect(e.droneId).toBe("drone-a");
    expect(e.specIndex).toBe(0);
    expect(e.claimIndex).toBe(0);
    expect(e.spec).toEqual({ key: "range.max", label: "Range", unit: "km", discoveredBy: "ai" });
    expect(e.claim["raw"]).toBe("100 km");
    expect(a.manifest.claimOccurrenceCount).toBe(1);
    expect(a.manifest.dispatchRowCount).toBe(1);
  });

  it("omits claimless drones and empty spec arrays but counts them in the manifest", () => {
    const empty = droneRow([], {
      id: "drone-empty",
      specs: [{ key: "unused", label: "Unused", discoveredBy: "seed", claims: [] }],
    });
    const a = makeA([empty, droneRow([claimRow()])], [dispatchRow()]);
    expect(a.envelopes).toHaveLength(1);
    expect(a.manifest.droneRowCount).toBe(2);
    expect(a.manifest.specAttributeRowCount).toBe(2);
    expect(a.manifest.claimBearingSpecAttributeCount).toBe(1);
  });

  it("sorts claims by locator and dispatches by id using code-unit order", () => {
    const twoClaims = droneRow([claimRow({ id: "second" }), claimRow({ id: "first" })]);
    const a = buildAFiles({
      drones: [droneRow([], { id: "z-drone" }), twoClaims],
      dispatches: [dispatchRow({ id: "src-9" }), dispatchRow({ id: "src-1" })],
      dispatchVerificationCount: 2,
    });
    expect(a.envelopes.map((e) => `${e.droneId}:${e.claimIndex}`)).toEqual([
      "drone-a:0",
      "drone-a:1",
    ]);
    expect(a.dispatches.map((d) => d["id"])).toEqual(["src-1", "src-9"]);
    expect(byCodeUnits("a", "b")).toBe(-1);
  });

  it("aborts A on structural corruption instead of quarantining it", () => {
    expect(() => makeA([droneRow([null])], [dispatchRow()])).toThrow();
    expect(() => makeA([droneRow([claimRow()], { specs: "bad" })], [dispatchRow()])).toThrow();
    expect(() =>
      makeA([droneRow([claimRow()], { specs: [{ key: "k", label: "L", claims: [] }] })], []),
    ).toThrow();
    expect(() => makeA([droneRow([claimRow()])], ['{"id":"x"}'])).toThrow();
    expect(() =>
      buildAFiles({
        drones: [droneRow([claimRow()])],
        dispatches: [dispatchRow()],
        dispatchVerificationCount: 2,
      }),
    ).toThrow();
  });

  it("hashes exact bytes and rejects a manifest that contains an extra field", () => {
    const a = makeA([droneRow([claimRow()])], [dispatchRow()]);
    expect(a.manifest.claimsSha256).toBe(hashText(a.claimsText));
    expect(a.manifest.dispatchesSha256).toBe(hashText(a.dispatchesText));
    expect(() => validateBManifest({ ...transformA(a, ACCEPT).manifest, extra: 1 })).toThrow();
  });
});

describe("D5 field mappings", () => {
  it("copies FrameRow-compatible fields and omits E2-derived and forbidden fields", () => {
    const { row, b, disposition } = one(
      claimRow({
        sourceUnit: "km",
        sourceUnitBasis: "value_text",
        occurrenceIndex: 3,
        lineage: { contentHash: "0123456789abcdef" },
      }),
    );
    expect(row).toMatchObject({
      sourceId: "src-1",
      url: "https://example.test/a",
      publishedAt: "2026-01-01T00:00:00Z",
      rawKey: "range.max",
      rawLabel: "Range",
      rawValue: "100 km",
      rawUnit: "km",
      excerpt: "The range is 100 km.",
      occurrenceIndex: 3,
      domain: "Air",
      systemClass: "platform",
      claimId: "c1",
    });
    for (const forbidden of [
      "subsystem",
      "language",
      "declaredLanguage",
      "origin",
      "priorAnalystVerdict",
      "exampleId",
      "frameId",
    ]) {
      expect(row).not.toHaveProperty(forbidden);
    }
    expect(disposition.primaryOutcome).toBe("candidate");
    expect(disposition.primaryReason).toBeNull();
    expect(disposition.candidateOrdinal).toBe(1);
    expect(disposition.candidateRowSha256).toBe(hashCanon(row));
    expect(b.manifest.candidateCount).toBe(1);
  });

  it("preserves an empty raw string and omits a missing raw with a diagnostic", () => {
    const empty = one(claimRow({ raw: "" }));
    expect(empty.row?.rawValue).toBe("");
    expect(empty.row?.excerpt).toBe("The range is 100 km.");

    const missing = one(claimRow({ raw: undefined, evidence: "The range is 100 km." }));
    expect(missing.row).not.toHaveProperty("rawValue");
    expect(missing.disposition.diagnostics).toContainEqual({
      stage: "C7",
      code: "missing_raw_value",
      field: "raw",
    });
    expect(missing.disposition.primaryOutcome).toBe("candidate");
  });

  it("quarantines a wrong-typed raw without conversion or fallback", () => {
    const { row, disposition } = one(claimRow({ raw: 100 }));
    expect(row).toBeUndefined();
    expect(disposition.primaryReason).toBe("invalid_raw_value");
    expect(disposition.primaryStage).toBe("C7");
  });

  it("selects the excerpt from evidence first, then raw, with trim and no dispatch fallback", () => {
    const fromEvidence = one(claimRow({ evidence: "  quoted text  ", raw: "raw text" }));
    expect(fromEvidence.row?.excerpt).toBe("quoted text");
    const fromRaw = one(claimRow({ evidence: "   ", raw: "  raw text  " }));
    expect(fromRaw.row?.excerpt).toBe("raw text");
    const none = one(claimRow({ evidence: "  ", raw: " " }));
    expect(none.disposition.primaryReason).toBe("no_usable_excerpt");
  });

  it("never accepts claim.date, createdAt or processedAt as publishedAt", () => {
    const { row } = one(
      claimRow({ date: "2020-01-01T00:00:00Z" }),
      {},
      {
        version: "test-bad-date-v1",
        publicationProvenance: {},
        hashProducers: {},
      },
    );
    expect(row).toBeUndefined();
    const accepted = one(
      claimRow({ date: "1999-01-01T00:00:00Z" }),
      {},
      {
        version: "test-date-v1",
        publicationProvenance: { "src-1": "proof-v1" },
        hashProducers: {},
      },
    );
    expect(accepted.row?.publishedAt).toBe("2026-01-01T00:00:00Z");
    expect(accepted.row?.publishedAt).not.toBe("1999-01-01T00:00:00Z");
  });

  it("normalizes a non-UTC timestamp to UTC before it can be hashed", () => {
    const { row } = one(
      claimRow(),
      {},
      {
        ...ACCEPT,
        version: "test-utc-v1",
        publicationProvenance: { "src-1": "proof-v1" },
      },
    );
    const withOffset = makeA(
      [droneRow([claimRow()])],
      [dispatchRow({ publishedAt: "2026-01-01T02:00:00+02:00" })],
    );
    const shifted = transformA(withOffset, ACCEPT);
    expect(shifted.candidateRows[0]?.publishedAt).toBe(row?.publishedAt);
  });
});

describe("D5 classification", () => {
  it("classifies standalone analyst claims as excluded analyst_claim", () => {
    const { disposition } = one(
      claimRow({
        source: "Analyst",
        extractionEngine: "analyst",
        review: { verdict: "confirmed", by: "analyst", at: "2026-01-01T00:00:00Z" },
      }),
    );
    expect(disposition.primaryOutcome).toBe("excluded");
    expect(disposition.primaryReason).toBe("analyst_claim");
  });

  it("classifies the original after an analyst move as excluded analyst_moved_original", () => {
    const { disposition } = one(
      claimRow({
        review: {
          verdict: "rejected",
          issue: "attribute",
          by: "analyst",
          movedTo: "speed.max",
          moveId: "attribute:id-2",
          at: "2026-01-01T00:00:00Z",
        },
      }),
    );
    expect(disposition.primaryOutcome).toBe("excluded");
    expect(disposition.primaryReason).toBe("analyst_moved_original");
  });

  it("keeps a complete filed claim as a candidate subject to later checks", () => {
    const { row, disposition } = one(
      claimRow({
        extractionEngine: "analyst",
        movedFrom: "speed.max",
        movedFromMoveId: "attribute:id-1",
        review: { verdict: "confirmed", at: "2026-01-01T00:00:00Z" },
      }),
    );
    expect(row?.sourceId).toBe("src-1");
    expect(disposition.primaryOutcome).toBe("candidate");
    expect(disposition.diagnostics).toContainEqual({ stage: "C2c", code: "classified" });
  });

  it("excludes rejected value and unit claims with distinct reason codes", () => {
    for (const [issue, reason] of [
      ["value", "analyst_rejected_value"],
      ["unit", "analyst_rejected_unit"],
    ] as const) {
      const { disposition } = one(
        claimRow({
          review: { verdict: "rejected", issue, by: "analyst", at: "2026-01-01T00:00:00Z" },
        }),
      );
      expect(disposition.primaryReason).toBe(reason);
      expect(disposition.primaryOutcome).toBe("excluded");
    }
  });

  it("applies C3 before C2 and names a complete chain chained_move_unsupported", () => {
    const { disposition } = one(
      claimRow({
        extractionEngine: "extractor",
        movedFrom: "speed.max",
        movedFromMoveId: "attribute:id-1",
        review: {
          verdict: "rejected",
          issue: "attribute",
          movedTo: "range.max",
          moveId: "attribute:id-2",
          at: "2026-01-01T00:00:00Z",
        },
      }),
    );
    expect(disposition.primaryOutcome).toBe("quarantined");
    expect(disposition.primaryStage).toBe("C3");
    expect(disposition.primaryReason).toBe("chained_move_unsupported");
    expect(disposition.diagnostics).toContainEqual({ stage: "C3", code: "C3-15" });
    expect(disposition.diagnostics).toContainEqual({
      stage: "C3",
      code: "chained_move_unsupported",
    });
  });

  it("does not label an invalid null-marker chain as chained_move_unsupported", () => {
    const { disposition } = one(
      claimRow({
        movedFrom: "speed.max",
        movedFromMoveId: "attribute:id-1",
        movedFromDroneId: null,
        review: {
          verdict: "rejected",
          issue: "attribute",
          movedTo: "range.max",
          moveId: "attribute:id-2",
          movedToDroneId: null,
          at: "2026-01-01T00:00:00Z",
        },
      }),
    );
    const codes = disposition.diagnostics.map((d) => d.code);
    expect(codes).toContain("C3-13");
    expect(codes).toContain("C3-14");
    expect(codes).not.toContain("C3-15");
    expect(disposition.primaryReason).not.toBe("chained_move_unsupported");
  });

  it("evaluates a hostile review.issue without invoking String()", () => {
    const hostile = { toString: "invalid" };
    const { disposition } = one(
      claimRow({
        review: {
          verdict: "rejected",
          issue: hostile,
          at: "2026-01-01T00:00:00Z",
        },
      }),
    );
    expect(() => String(hostile)).toThrow(TypeError);
    expect(disposition.primaryReason).toBe("C3-9");
    expect(disposition.diagnostics).toContainEqual({ stage: "C3", code: "C3-9" });
  });

  it("quarantines a present non-object review with its own reason code", () => {
    const { disposition, a } = one(claimRow({ review: "confirmed" }));
    expect(disposition.primaryReason).toBe("invalid_review_structure");
    expect(a.envelopes[0]!.claim["review"]).toBe("confirmed");
  });

  it("keeps every matching diagnostic while choosing one primary disposition", () => {
    const { disposition } = one(
      claimRow({
        raw: 12,
        occurrenceIndex: -1,
        sourceUnit: "",
      }),
    );
    expect(disposition.primaryStage).toBe("C4");
    expect(disposition.primaryReason).toBe("invalid_occurrence_index");
    const codes = disposition.diagnostics.map((d) => d.code);
    expect(codes).toContain("invalid_raw_value");
    expect(codes).toContain("invalid_source_unit");
    const stages = disposition.diagnostics.map((d) => d.stage);
    expect(stages).toEqual([...stages].sort(byCodeUnits));
  });
});

describe("D5 reference, status and field rules", () => {
  it("applies B10 missing, orphan and invalid reference outcomes", () => {
    expect(one(claimRow({ sourceId: undefined })).disposition.primaryReason).toBe(
      "missing_source_dispatch_reference",
    );
    expect(one(claimRow({ sourceId: "missing" })).disposition.primaryReason).toBe(
      "orphan_dispatch_reference",
    );
    expect(one(claimRow({ sourceId: 7 })).disposition.primaryReason).toBe(
      "invalid_source_reference",
    );
  });

  it("applies the C13 status policy from the A snapshot", () => {
    const cases = [
      ["pending", "quarantined", "dispatch_status_pending"],
      ["failed", "quarantined", "dispatch_failed"],
      ["irrelevant", "excluded", "dispatch_irrelevant"],
      ["duplicate", "excluded", "dispatch_duplicate"],
    ] as const;
    for (const [status, outcome, reason] of cases) {
      const a = makeA([droneRow([claimRow()])], [dispatchRow({ status })]);
      const d = transformA(a, ACCEPT).dispositions[0]!;
      expect([d.primaryOutcome, d.primaryReason]).toEqual([outcome, reason]);
    }
  });

  it("copies only valid occurrence indexes and system classes", () => {
    expect(one(claimRow({ occurrenceIndex: 0 })).row?.occurrenceIndex).toBe(0);
    expect(one(claimRow({ occurrenceIndex: -1 })).disposition.primaryReason).toBe(
      "invalid_occurrence_index",
    );
    expect(one(claimRow({ occurrenceIndex: null })).disposition.primaryReason).toBe(
      "invalid_occurrence_index",
    );
    expect(one(claimRow(), { systemClass: "effector" }).row?.systemClass).toBe("effector");
    expect(one(claimRow(), { systemClass: "wingship" }).disposition.primaryReason).toBe(
      "invalid_system_class",
    );
    expect(one(claimRow(), { systemClass: undefined }).row).not.toHaveProperty("systemClass");
    const wrongType = one(claimRow(), { systemClass: 7 });
    expect(wrongType.a.envelopes[0]!.droneSystemClass).toBe(7);
    expect(wrongType.disposition.primaryReason).toBe("invalid_system_class");
  });

  it("keeps maximumCreatedAt independent from publishedAt", () => {
    const a = makeA(
      [droneRow([claimRow()], { createdAt: "2024-01-01T00:00:00Z" })],
      [dispatchRow({ createdAt: "2025-01-01T00:00:00Z", publishedAt: "2026-01-01T00:00:00Z" })],
    );
    expect(a.manifest.snapshotBoundary.maximumCreatedAt).toBe("2025-01-01T00:00:00Z");
    expect(a.manifest.snapshotBoundary.maximumPublishedAt).toBe("2026-01-01T00:00:00Z");
  });

  it("copies sourceUnit only with a verified basis", () => {
    expect(one(claimRow({ sourceUnit: "km", sourceUnitBasis: "quote" })).row?.rawUnit).toBe("km");
    expect(
      one(claimRow({ sourceUnit: "km", sourceUnitBasis: "extractor_unverified" })).disposition
        .primaryReason,
    ).toBe("unverified_source_unit");
    expect(
      one(claimRow({ sourceUnit: " ", sourceUnitBasis: "value_text" })).disposition.primaryReason,
    ).toBe("invalid_source_unit");
    expect(one(claimRow({ sourceUnit: undefined })).row).not.toHaveProperty("rawUnit");
  });

  it("never reconstructs a unit from the attribute unit or the raw text", () => {
    const { row, disposition } = one(claimRow({ raw: "100", sourceUnit: undefined }));
    expect(row?.rawUnit).toBeUndefined();
    expect(disposition.primaryOutcome).toBe("candidate");
  });
});

describe("D5 C9 content hash", () => {
  it("uses dispatch hash first and lineage only as fallback", () => {
    const dispatchOnly = one(claimRow({ lineage: undefined }));
    expect(dispatchOnly.row?.contentHash).toBeUndefined();

    const withDispatchHash = makeA(
      [droneRow([claimRow()])],
      [dispatchRow({ contentHash: "0123456789abcdef" })],
    );
    expect(transformA(withDispatchHash, ACCEPT).candidateRows[0]?.contentHash).toBe(
      "0123456789abcdef",
    );

    const withoutDispatchHash = makeA(
      [droneRow([claimRow({ lineage: { contentHash: "fedcba9876543210" } })])],
      [dispatchRow({ contentHash: "" })],
    );
    const lineageB = transformA(withoutDispatchHash, ACCEPT);
    expect(lineageB.candidateRows[0]?.contentHash).toBe("fedcba9876543210");
    expect(lineageB.dispositions[0]?.diagnostics).toContainEqual({
      stage: "C9",
      code: "content_hash_source_lineage",
      field: "contentHash",
    });
  });

  it("quarantines conflicts, invalid values and unverified algorithm versions", () => {
    const conflict = makeA(
      [droneRow([claimRow({ lineage: { contentHash: "fedcba9876543210" } })])],
      [dispatchRow({ contentHash: "0123456789abcdef" })],
    );
    expect(transformA(conflict, ACCEPT).dispositions[0]?.primaryReason).toBe(
      "content_hash_conflict",
    );

    const invalid = makeA(
      [droneRow([claimRow()])],
      [dispatchRow({ contentHash: "ABCDEF0123456789" })],
    );
    expect(transformA(invalid, ACCEPT).dispositions[0]?.primaryReason).toBe("invalid_content_hash");

    const noRegister = makeA(
      [droneRow([claimRow()])],
      [dispatchRow({ contentHash: "0123456789abcdef" })],
    );
    expect(transformA(noRegister, ACCEPT_NO_HASH).dispositions[0]?.primaryReason).toBe(
      "content_hash_version_unverified",
    );
  });

  it("treats an empty hash string as absent", () => {
    const a = makeA(
      [droneRow([claimRow({ lineage: { contentHash: "" } })])],
      [dispatchRow({ contentHash: "" })],
    );
    const b = transformA(a, ACCEPT);
    expect(b.candidateRows[0]).not.toHaveProperty("contentHash");
    expect(b.dispositions[0]?.diagnostics).toContainEqual({
      stage: "C9",
      code: "missing_content_hash",
      field: "contentHash",
    });
  });
});

describe("D5 determinism, manifests and verification", () => {
  it("fixes ID hashes with canonical arrays and orders strings by code units", () => {
    expect(hashIdList(["a", "b|c"])).not.toBe(hashIdList(["a|b", "c"]));
    expect(hashIdList(["b", "a"])).toBe(hashCanon(["a", "b"]));
    expect(byCodeUnits("\u00e9", "z")).toBe(1);
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it("writes empty JSONL files as zero bytes and non-empty files with one trailing LF", () => {
    expect(toJsonl([])).toBe("");
    const empty = transformA(makeA([], []), FAIL_CLOSED_PROFILE);
    expect(empty.candidateRowsText).toBe("");
    expect(empty.dispositionsText).toBe("");
    expect(empty.quarantineText).toBe("");
    const nonEmpty = transformA(makeA([droneRow([claimRow()])], [dispatchRow()]), ACCEPT);
    expect(nonEmpty.dispositionsText.endsWith("\n")).toBe(true);
    expect(nonEmpty.dispositionsText.endsWith("\n\n")).toBe(false);
  });

  it("replays byte-identically from files and reports a tampered B file", () => {
    const dir = mkdtempSync(join(tmpdir(), "d5-contract-"));
    try {
      const a = makeA([droneRow([claimRow()])], [dispatchRow()]);
      writeAFiles(join(dir, "a"), a);
      const writtenA = readAFiles(join(dir, "a"));
      const b = transformA(writtenA, ACCEPT);
      writeBFiles(join(dir, "b"), b);
      const writtenB = readBFiles(join(dir, "b"));
      expect(verifyD5(writtenA, writtenB, ACCEPT)).toEqual([]);

      const tampered = transformA(writtenA, ACCEPT);
      tampered.candidateRowsText = `${tampered.candidateRowsText} `;
      expect(verifyD5(writtenA, tampered, ACCEPT).length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not allow a self-referential manifest hash", () => {
    const a = makeA([droneRow([claimRow()])], [dispatchRow()]);
    const b = transformA(a, ACCEPT);
    expect(b.manifest).not.toHaveProperty("manifestSha256");
    expect(Object.keys(b.manifest)).not.toContain("selfSha256");
    expect(() => validateBManifest({ ...b.manifest, manifestSha256: "x" })).toThrow();
  });

  it("keeps the accounting invariant across all three outcomes", () => {
    const a = makeA(
      [
        droneRow([
          claimRow(),
          claimRow({
            id: "c2",
            source: "Analyst",
            extractionEngine: "analyst",
            review: { verdict: "confirmed", at: "x" },
          }),
          claimRow({ id: "c3", raw: 5 }),
        ]),
      ],
      [dispatchRow()],
    );
    const b = transformA(a, ACCEPT);
    expect(b.manifest.occurrenceCount).toBe(3);
    expect(b.manifest.candidateCount + b.manifest.excludedCount + b.manifest.quarantinedCount).toBe(
      b.manifest.occurrenceCount,
    );
    expect(verifyD5(a, b, ACCEPT)).toEqual([]);
  });

  it("uses the fail-closed profile when no provenance proof exists", () => {
    const a = makeA([droneRow([claimRow()])], [dispatchRow()]);
    const b = transformA(a, FAIL_CLOSED_PROFILE);
    expect(b.manifest.candidateCount).toBe(0);
    expect(b.dispositions[0]?.primaryStage).toBe("C1a");
    expect(transformationVersion(FAIL_CLOSED_PROFILE)).toBe("d5-candidate-1.0.0+fail-closed-v1");
  });
});

describe("D5 review fixes I1–I4", () => {
  it("numbers candidate rows by candidate-file position, not disposition position", () => {
    const a = makeA(
      [
        droneRow([
          claimRow({
            id: "excluded",
            source: "Analyst",
            extractionEngine: "analyst",
            review: { verdict: "confirmed", at: "2026-01-01T00:00:00Z" },
          }),
          claimRow({ id: "first-candidate" }),
          claimRow({ id: "quarantined", raw: 5 }),
          claimRow({ id: "second-candidate" }),
        ]),
      ],
      [dispatchRow()],
    );
    const b = transformA(a, ACCEPT);
    expect(b.dispositions.map((d) => d.primaryOutcome)).toEqual([
      "excluded",
      "candidate",
      "quarantined",
      "candidate",
    ]);
    expect(b.dispositions.map((d) => d.candidateOrdinal)).toEqual([null, 1, null, 2]);
    expect(verifyD5(a, b, ACCEPT)).toEqual([]);

    const broken = transformA(a, ACCEPT);
    broken.dispositions = broken.dispositions.map((d) =>
      d.primaryOutcome === "candidate" ? { ...d, candidateOrdinal: 99 } : d,
    ) as typeof broken.dispositions;
    expect(verifyD5(a, broken, ACCEPT).some((s) => s.includes("expected 1"))).toBe(true);
  });

  it("rejects a consistently hashed A whose occurrences are out of locator order", () => {
    const a = makeA(
      [droneRow([claimRow({ id: "one" }), claimRow({ id: "two" })])],
      [dispatchRow()],
    );
    const swapped = [a.envelopes[1]!, a.envelopes[0]!];
    const claimsText = toJsonl(swapped);
    const manipulated: AFiles = {
      ...a,
      envelopes: swapped,
      claimsText,
      manifest: { ...a.manifest, claimsSha256: hashText(claimsText) },
    };
    const b = transformA(manipulated, ACCEPT);
    expect(hashText(manipulated.claimsText)).toBe(b.manifest.aClaimsSha256);
    const issues = verifyD5(manipulated, b, ACCEPT);
    expect(issues).toContain("A claims line 2 is not in canonical locator order");
  });

  it("rejects duplicate locators and duplicate dispatch ids even with consistent hashes", () => {
    const a = makeA(
      [droneRow([claimRow(), claimRow({ id: "two" })])],
      [dispatchRow(), dispatchRow({ id: "src-2" })],
    );
    const dupClaims = [a.envelopes[0]!, { ...a.envelopes[0]! }];
    const claimsText = toJsonl(dupClaims);
    const dupDispatch = [a.dispatches[0]!, { ...a.dispatches[0]! }];
    const dispatchesText = toJsonl(dupDispatch);
    const manipulated: AFiles = {
      ...a,
      envelopes: dupClaims,
      dispatches: dupDispatch,
      claimsText,
      dispatchesText,
      manifest: {
        ...a.manifest,
        claimsSha256: hashText(claimsText),
        dispatchesSha256: hashText(dispatchesText),
        claimBearingSpecAttributeCount: 1,
      },
    };
    const issues = verifyD5(manipulated, transformA(manipulated, ACCEPT), ACCEPT);
    expect(issues).toContain("A contains a duplicate claim locator");
    expect(issues).toContain("A contains a duplicate dispatch id");
  });

  it("rejects noncanonical bytes and bad line endings even with consistent hashes", () => {
    const a = makeA([droneRow([claimRow()])], [dispatchRow()]);
    const first = JSON.parse(a.claimsText.split("\n")[0]!) as Obj;
    const pretty = `{ "claim": ${JSON.stringify(first["claim"])}, "claimIndex": 0 }`;
    const claimsText = `${pretty}\n`;
    const manipulated: AFiles = {
      ...a,
      claimsText,
      manifest: { ...a.manifest, claimsSha256: hashText(claimsText) },
    };
    const b = transformA(manipulated, ACCEPT);
    const issues = verifyD5(manipulated, b, ACCEPT);
    expect(issues.some((s) => s.includes("is not canonical JSON"))).toBe(true);

    const crText = `${a.claimsText.replace(/\n/g, "\r\n")}`;
    const crA: AFiles = {
      ...a,
      claimsText: crText,
      manifest: { ...a.manifest, claimsSha256: hashText(crText) },
    };
    const crIssues = verifyD5(crA, transformA(crA, ACCEPT), ACCEPT);
    expect(crIssues.some((s) => s.includes("contains CR bytes"))).toBe(true);
  });

  it("omits invalid claim ids from B while preserving them in A", () => {
    for (const invalid of ["", "   ", null, 7]) {
      const { a, b, disposition } = one(claimRow({ id: invalid }));
      expect(a.envelopes[0]!.claim["id"]).toBe(invalid);
      expect(disposition).not.toHaveProperty("claimId");
      expect(disposition.primaryReason).toBe("invalid_claim_id_frame");
      expect(disposition.diagnostics).toContainEqual({
        stage: "B1",
        code: "invalid_claim_id_frame",
        field: "id",
        observedType: typeof invalid === "object" ? "null" : typeof invalid,
      });
      expect(() => validateDisposition(b.dispositions[0], "disposition")).not.toThrow();
      expect(b.quarantine[0]).not.toHaveProperty("claimId");
      expect(() => validateQuarantineRecord(b.quarantine[0], "quarantine")).not.toThrow();
      expect(verifyD5(a, b, ACCEPT)).toEqual([]);
    }
  });

  it("verifies table ids against JSONB ids and refuses duplicates", () => {
    const row = dispatchRow();
    expect(checkTableIdentity([{ id: "src-1", data: row }], "dispatches")).toEqual([row]);
    expect(() => checkTableIdentity([{ id: "other", data: row }], "dispatches")).toThrow(
      /JSONB id disagrees/,
    );
    expect(() =>
      checkTableIdentity(
        [
          { id: "src-1", data: row },
          { id: "src-1", data: row },
        ],
        "dispatches",
      ),
    ).toThrow(/duplicate table id/);
    expect(() => checkTableIdentity([{ id: "src-1", data: "{}" }], "dispatches")).toThrow(
      /expected an object/,
    );
  });
});

describe("D5 byte integrity and timestamp metadata", () => {
  it("fails closed on invalid UTF-8 and hashes the raw bytes, not a lossy decode", () => {
    const dir = mkdtempSync(join(tmpdir(), "d5-utf8-"));
    try {
      const a = makeA([droneRow([claimRow({ evidence: "range \uFFFD 100 km" })])], [dispatchRow()]);
      const aDir = join(dir, "a");
      writeAFiles(aDir, a);
      const valid = readAFiles(aDir);
      const b = transformA(valid, ACCEPT);
      expect(verifyD5(valid, b, ACCEPT)).toEqual([]);

      const path = join(aDir, "claims.jsonl");
      const bytes = readFileSync(path);
      const validSequence = Buffer.from("\uFFFD");
      const index = bytes.indexOf(validSequence);
      expect(index).toBeGreaterThan(-1);
      const tampered = Buffer.concat([
        bytes.subarray(0, index),
        Buffer.from([0xff]),
        bytes.subarray(index + validSequence.length),
      ]);
      // Node's ordinary UTF-8 decode hides the change; the raw-byte hash does not.
      expect(tampered.toString("utf8")).toBe(bytes.toString("utf8"));
      expect(hashBytes(tampered)).not.toBe(hashBytes(bytes));

      writeFileSync(path, tampered);
      expect(() => readAFiles(aDir)).toThrow(/invalid UTF-8/);

      const simulated: AFiles = { ...valid, claimsBytes: tampered };
      const issues = verifyD5(simulated, b, ACCEPT);
      expect(issues).toContain("A manifest claimsSha256 disagrees with claims bytes");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("chooses maximum timestamps by UTC instant with a deterministic tie-break", () => {
    const a = makeA(
      [droneRow([claimRow()], { createdAt: "2026-01-01T23:30:00Z" })],
      [
        dispatchRow({
          id: "src-1",
          publishedAt: "2026-01-02T00:00:00+02:00",
          createdAt: "2026-01-01T00:00:00Z",
        }),
        dispatchRow({
          id: "src-2",
          publishedAt: "2026-01-01T23:30:00Z",
          createdAt: "2026-01-01T12:00:00Z",
        }),
      ],
    );
    expect(a.manifest.snapshotBoundary.maximumPublishedAt).toBe("2026-01-01T23:30:00Z");
    expect(a.manifest.snapshotBoundary.maximumCreatedAt).toBe("2026-01-01T23:30:00Z");
  });
});

describe("D5 import purity", () => {
  it("keeps transform and verify free of database and resolver imports", async () => {
    const { readFile } = await import("node:fs/promises");
    const root = process.cwd();
    for (const file of [
      "scripts/lib/d5-shared.ts",
      "scripts/lib/d5-transform.ts",
      "scripts/lib/d5-verify.ts",
      "scripts/lib/d5-types.ts",
    ]) {
      const text = await readFile(join(root, file), "utf8");
      expect(text).not.toMatch(/from ["'][^"']*(db\.server|postgres-store\.server|postgres["'])/);
      expect(text).not.toMatch(/from ["'][^"']*(language|semantic-result|resolver)/);
    }
  });
});
