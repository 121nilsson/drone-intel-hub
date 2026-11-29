/**
 * D5 transformation core: A -> B. Pure, deterministic, database-free.
 *
 * The predicates below are the approved C3/C2/C15 rules transcribed from the frozen contract.
 * A localizable claim with malformed field values is quarantined by an explicit field rule; it is
 * never repaired and never becomes an A abort.
 */
import type { FrameRow } from "../../src/entities/normalization/semantic-eval/types";
import {
  D5_CANDIDATE_SCHEMA_VERSION,
  D5_E2_CONSUMER_SCHEMA_VERSION,
  SYSTEM_CLASSES,
  isRecord,
  transformationVersion,
  type BManifest,
  type D5Profile,
  type Diagnostic,
  type Disposition,
  type QuarantineRecord,
  type UnknownValue,
} from "./d5-types";
import {
  AFiles,
  BFiles,
  canonicalJson,
  hashCanon,
  hasOwn,
  hashText,
  observedType,
  sortDiagnostics,
  toJsonl,
} from "./d5-shared";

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

const asReviewLike = (v: UnknownValue): ReviewLike | undefined =>
  isRecord(v) ? (v as ReviewLike) : undefined;

/** Deliberately includes null: the locked C3 predicates keep their original `!== undefined` meaning. */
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

const invalidMoveId = (v: UnknownValue): boolean =>
  defined(v) && (!isNonEmptyString(v) || hasUnknownMovePrefix(v));

/**
 * A complete move requires a strictly absent drone marker for an attribute move. `null` is defined,
 * so an invalid chain cannot satisfy C3-15 while C3-13/C3-14 still diagnose it.
 */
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
      r !== undefined &&
      ((isAttributeMoveId(r.moveId) && defined(r.movedToDroneId)) ||
        (isSystemMoveId(r.moveId) && !defined(r.movedToDroneId))),
    "C3-15": completeIncomingMove(c) && completeOutgoingMove(r),
  };
};

const anyC3 = (c: ClaimLike): boolean => Object.values(c3(c)).some(Boolean);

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
  return (
    r !== undefined &&
    completeOutgoingMove(r) &&
    r.by === "analyst" &&
    !hasClaimMoveMarkers(c) &&
    !anyC3(c)
  );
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

const HASH16 = /^[0-9a-f]{16}$/;
const ISO_WITH_TIMEZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

interface RuleHit {
  priority: number;
  kind: "quarantine" | "exclude";
  stage: string;
  code: string;
}

interface Evaluation {
  primary: { kind: "candidate" } | RuleHit;
  diagnostics: Diagnostic[];
  frame?: FrameRow;
}

/** Primary disposition and diagnostic collection are separate operations (contract 12.2). */
function evaluateOccurrence(
  envelope: AFiles["envelopes"][number],
  dispatchIndex: ReadonlyMap<string, Record<string, unknown>>,
  profile: D5Profile,
): Evaluation {
  const c = envelope.claim as ClaimLike;
  const cr = c as Record<string, unknown>;
  const r = asReviewLike(c.review);
  const hits: RuleHit[] = [];
  const diagnostics: Diagnostic[] = [];

  const note = (stage: string, code: string, field?: string, type?: string): void => {
    const d: Diagnostic = { stage, code };
    if (field !== undefined) d.field = field;
    if (type !== undefined) d.observedType = type;
    diagnostics.push(d);
  };
  const decide = (priority: number, kind: RuleHit["kind"], stage: string, code: string): void => {
    hits.push({ priority, kind, stage, code });
    note(stage, code);
  };

  // 1 — C3. Every match is preserved; C3-15 is named explicitly when it matches.
  const matches = c3(c);
  const matched = Object.keys(matches).filter((id) => matches[id]);
  if (matched.length > 0) {
    for (const id of matched) note("C3", id);
    const numbered = matched.filter((id) => /^C3-\d+$/.test(id));
    const lowest = numbered.sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)))[0] ?? "C3-15";
    const primary = matches["C3-15"] ? "chained_move_unsupported" : lowest;
    if (primary === "chained_move_unsupported") note("C3", primary);
    hits.push({ priority: 1, kind: "quarantine", stage: "C3", code: primary });
  }

  // 2 — C2c is a classification only and continues through every later check.
  if (c2c(c)) note("C2c", "classified");

  // 3–5 — final exclusions.
  if (c2b(c)) decide(3, "exclude", "C2b", "analyst_moved_original");
  if (c2a(c)) decide(4, "exclude", "C2a", "analyst_claim");
  if (c15(c)) {
    decide(
      5,
      "exclude",
      "C15",
      r?.issue === "unit" ? "analyst_rejected_unit" : "analyst_rejected_value",
    );
  }

  // 6 — B10 reference integrity. C2a has already left the accounting as an exclusion.
  let dispatch: Record<string, unknown> | undefined;
  let sourceId: string | undefined;
  const sourceRaw = cr["sourceId"];
  if (sourceRaw === undefined) {
    decide(6, "quarantine", "B10", "missing_source_dispatch_reference");
  } else if (!isNonEmptyString(sourceRaw)) {
    hits.push({ priority: 6, kind: "quarantine", stage: "B10", code: "invalid_source_reference" });
    note("B10", "invalid_source_reference", "sourceId", observedType(sourceRaw));
  } else {
    dispatch = dispatchIndex.get(sourceRaw);
    if (dispatch === undefined) {
      hits.push({
        priority: 6,
        kind: "quarantine",
        stage: "B10",
        code: "orphan_dispatch_reference",
      });
      note("B10", "orphan_dispatch_reference", "sourceId");
    } else {
      sourceId = sourceRaw;
    }
  }

  // 7 — C1a: only version-proven source publication time may become publishedAt.
  let publishedAt: string | undefined;
  if (dispatch !== undefined) {
    const sid = dispatch["sourceId"];
    const sourceName = isString(dispatch["sourceName"]) ? dispatch["sourceName"].toLowerCase() : "";
    const sourceIdText = isString(sid) ? sid.toLowerCase() : "";
    const url = isString(dispatch["url"]) ? dispatch["url"].toLowerCase() : "";
    const looksLikeXOrJina = [sourceName, sourceIdText, url].some((s) =>
      ["x.com", "twitter.com", "r.jina.ai"].some((needle) => s.includes(needle)),
    );
    const proof = isString(sid) ? profile.publicationProvenance[sid] : undefined;
    const raw = dispatch["publishedAt"];
    const parsed =
      !looksLikeXOrJina &&
      isString(proof) &&
      proof.trim().length > 0 &&
      isString(raw) &&
      ISO_WITH_TIMEZONE.test(raw)
        ? new Date(raw)
        : undefined;
    if (parsed === undefined || Number.isNaN(parsed.getTime())) {
      hits.push({
        priority: 7,
        kind: "quarantine",
        stage: "C1a",
        code: "invalid_published_at_frame",
      });
      note(
        "C1a",
        "invalid_published_at_frame",
        "publishedAt",
        isString(raw) ? undefined : observedType(raw),
      );
    } else {
      const iso = parsed.toISOString();
      publishedAt = iso.endsWith(".000Z") ? `${iso.slice(0, -5)}Z` : iso;
    }
  }

  // 8 — C13 status from the A snapshot only.
  if (dispatch !== undefined) {
    switch (dispatch["status"]) {
      case "pending":
        decide(8, "quarantine", "C13", "dispatch_status_pending");
        break;
      case "failed":
        decide(8, "quarantine", "C13", "dispatch_failed");
        break;
      case "irrelevant":
        decide(8, "exclude", "C13", "dispatch_irrelevant");
        break;
      case "duplicate":
        decide(8, "exclude", "C13", "dispatch_duplicate");
        break;
      default:
        break;
    }
  }

  // 9 — C4: only a genuinely stored occurrenceIndex is copied.
  let occurrenceIndex: number | undefined;
  if (hasOwn(c as Record<string, unknown>, "occurrenceIndex")) {
    const v = (c as Record<string, unknown>)["occurrenceIndex"];
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
      hits.push({ priority: 9, kind: "quarantine", stage: "C4", code: "invalid_occurrence_index" });
      note("C4", "invalid_occurrence_index", "occurrenceIndex", observedType(v));
    } else {
      occurrenceIndex = v;
    }
  }

  // 10 — C5: copy only an exact allowed systemClass.
  let systemClass: string | undefined;
  const sc = envelope.droneSystemClass;
  if (sc !== undefined) {
    if (typeof sc !== "string" || !SYSTEM_CLASSES.includes(sc as (typeof SYSTEM_CLASSES)[number])) {
      hits.push({ priority: 10, kind: "quarantine", stage: "C5", code: "invalid_system_class" });
      note("C5", "invalid_system_class", "droneSystemClass", observedType(sc));
    } else {
      systemClass = sc;
    }
  }

  // 11 — a present non-object review is malformed stored data, never a synthetic object.
  if (c.review !== undefined && !isRecord(c.review)) {
    hits.push({
      priority: 11,
      kind: "quarantine",
      stage: "review_structure",
      code: "invalid_review_structure",
    });
    note("review_structure", "invalid_review_structure", "review", observedType(c.review));
  }

  // 12 — malformed non-ID move markers on a localizable claim.
  const markers: ReadonlyArray<readonly [string, UnknownValue]> = [
    ["movedFrom", c.movedFrom],
    ["movedFromDroneId", c.movedFromDroneId],
    ...(r !== undefined
      ? ([
          ["movedTo", r.movedTo],
          ["movedToDroneId", r.movedToDroneId],
        ] as const)
      : []),
  ];
  for (const [field, v] of markers) {
    if (defined(v) && !isNonEmptyString(v)) {
      hits.push({
        priority: 12,
        kind: "quarantine",
        stage: "move_marker",
        code: "invalid_move_marker",
      });
      note("move_marker", "invalid_move_marker", field, observedType(v));
    }
  }

  // 13–14 — C7: exact copy, including "", or a secondary diagnostic when absent.
  let rawValue: string | undefined;
  if (cr["raw"] !== undefined) {
    if (!isString(cr["raw"])) {
      hits.push({ priority: 13, kind: "quarantine", stage: "C7", code: "invalid_raw_value" });
      note("C7", "invalid_raw_value", "raw", observedType(cr["raw"]));
    } else {
      rawValue = cr["raw"];
    }
  } else {
    note("C7", "missing_raw_value", "raw");
  }

  // 15 — C8: only a unit with a verified basis is copied.
  let rawUnit: string | undefined;
  const sourceUnit = (c as Record<string, unknown>)["sourceUnit"];
  const basis = (c as Record<string, unknown>)["sourceUnitBasis"];
  if (sourceUnit === undefined) {
    note("C8", "missing_source_unit", "sourceUnit");
  } else if (!isNonEmptyString(sourceUnit)) {
    hits.push({ priority: 15, kind: "quarantine", stage: "C8", code: "invalid_source_unit" });
    note("C8", "invalid_source_unit", "sourceUnit", observedType(sourceUnit));
  } else if (basis !== "value_text" && basis !== "quote") {
    hits.push({ priority: 15, kind: "quarantine", stage: "C8", code: "unverified_source_unit" });
    note("C8", "unverified_source_unit", "sourceUnitBasis", observedType(basis));
  } else {
    rawUnit = sourceUnit;
  }

  // 16 — C9: dispatch hash first, lineage fallback, with a versioned producer register.
  let contentHash: string | undefined;
  const dispatchHash = dispatch?.["contentHash"];
  const lineage = (c as Record<string, unknown>)["lineage"];
  const lineageHash = isRecord(lineage) ? lineage["contentHash"] : undefined;
  const dHash = dispatchHash === "" ? undefined : dispatchHash;
  const lHash = lineageHash === "" ? undefined : lineageHash;
  if (dHash !== undefined || lHash !== undefined) {
    if ((dHash !== undefined && !isString(dHash)) || (lHash !== undefined && !isString(lHash))) {
      hits.push({ priority: 16, kind: "quarantine", stage: "C9", code: "invalid_content_hash" });
      note("C9", "invalid_content_hash", "contentHash");
    } else if (
      dHash !== undefined &&
      lHash !== undefined &&
      !HASH16.test(dHash as string) &&
      HASH16.test(lHash as string)
    ) {
      hits.push({ priority: 16, kind: "quarantine", stage: "C9", code: "invalid_content_hash" });
      note("C9", "invalid_content_hash", "contentHash", "string");
    } else if (
      dHash !== undefined &&
      lHash !== undefined &&
      HASH16.test(dHash as string) &&
      !HASH16.test(lHash as string)
    ) {
      hits.push({ priority: 16, kind: "quarantine", stage: "C9", code: "invalid_content_hash" });
      note("C9", "invalid_content_hash", "contentHash", "string");
    } else if (
      dHash !== undefined &&
      lHash !== undefined &&
      HASH16.test(dHash as string) &&
      HASH16.test(lHash as string) &&
      dHash !== lHash
    ) {
      hits.push({ priority: 16, kind: "quarantine", stage: "C9", code: "content_hash_conflict" });
      note("C9", "content_hash_conflict", "contentHash");
    } else {
      const fromDispatch = dHash !== undefined;
      const chosen = (fromDispatch ? dHash : lHash) as string;
      if (!HASH16.test(chosen)) {
        hits.push({ priority: 16, kind: "quarantine", stage: "C9", code: "invalid_content_hash" });
        note("C9", "invalid_content_hash", "contentHash", "string");
      } else {
        const fieldSource = fromDispatch ? "dispatch" : "lineage";
        const sid = dispatch?.["sourceId"];
        const registered = isString(sid)
          ? profile.hashProducers[`${sid}:${fieldSource}`]
          : undefined;
        if (!isString(registered) || registered.trim().length === 0) {
          hits.push({
            priority: 16,
            kind: "quarantine",
            stage: "C9",
            code: "content_hash_version_unverified",
          });
          note("C9", "content_hash_version_unverified", "contentHash");
        } else {
          contentHash = chosen;
          if (!fromDispatch) note("C9", "content_hash_source_lineage", "contentHash");
        }
      }
    }
  } else {
    note("C9", "missing_content_hash", "contentHash");
  }

  // 17 — B1: remaining FrameRow representability, with no dispatch-text fallback.
  const rawKey = envelope.spec.key;
  if (rawKey.trim().length === 0) {
    hits.push({ priority: 17, kind: "quarantine", stage: "B1", code: "empty_raw_key_frame" });
    note("B1", "empty_raw_key_frame", "rawKey");
  }
  const evidence = (c as Record<string, unknown>)["evidence"];
  const excerpt =
    isString(evidence) && evidence.trim().length > 0
      ? evidence.trim()
      : isString(rawValue) && rawValue.trim().length > 0
        ? rawValue.trim()
        : undefined;
  if (excerpt === undefined) {
    hits.push({ priority: 17, kind: "quarantine", stage: "B1", code: "no_usable_excerpt" });
    note("B1", "no_usable_excerpt", "evidence");
  }
  let claimId: string | undefined;
  if (cr["id"] !== undefined) {
    if (!isNonEmptyString(cr["id"])) {
      hits.push({ priority: 17, kind: "quarantine", stage: "B1", code: "invalid_claim_id_frame" });
      note("B1", "invalid_claim_id_frame", "id", observedType(cr["id"]));
    } else {
      claimId = cr["id"];
    }
  }

  const primary: Evaluation["primary"] = hits.sort((a, b) => a.priority - b.priority)[0] ?? {
    kind: "candidate",
  };

  if (
    primary.kind !== "candidate" ||
    sourceId === undefined ||
    publishedAt === undefined ||
    excerpt === undefined
  ) {
    return { primary, diagnostics: sortDiagnostics(diagnostics) };
  }

  const url = dispatch !== undefined && isString(dispatch["url"]) ? dispatch["url"] : undefined;
  const frame: FrameRow = {
    sourceId,
    rawKey,
    rawLabel: envelope.spec.label,
    excerpt,
    publishedAt,
    ...(url !== undefined ? { url } : {}),
    ...(rawValue !== undefined ? { rawValue } : {}),
    ...(rawUnit !== undefined ? { rawUnit } : {}),
    ...(contentHash !== undefined ? { contentHash } : {}),
    ...(occurrenceIndex !== undefined ? { occurrenceIndex } : {}),
    ...(envelope.droneDomain.length > 0 ? { domain: envelope.droneDomain } : {}),
    ...(systemClass !== undefined ? { systemClass } : {}),
    ...(claimId !== undefined ? { claimId } : {}),
  };
  return { primary, diagnostics: sortDiagnostics(diagnostics), frame };
}

export function transformA(a: AFiles, profile: D5Profile): BFiles {
  const version = transformationVersion(profile);
  const dispatchIndex = new Map<string, Record<string, unknown>>();
  for (const dispatch of a.dispatches) {
    dispatchIndex.set(dispatch["id"] as string, dispatch);
  }

  const candidateRows: FrameRow[] = [];
  const dispositions: Disposition[] = [];
  const quarantine: QuarantineRecord[] = [];

  for (const envelope of a.envelopes) {
    const evaluation = evaluateOccurrence(envelope, dispatchIndex, profile);
    const locator = {
      droneId: envelope.droneId,
      specIndex: envelope.specIndex,
      claimIndex: envelope.claimIndex,
    };
    const base = {
      schemaVersion: D5_CANDIDATE_SCHEMA_VERSION as typeof D5_CANDIDATE_SCHEMA_VERSION,
      transformationVersion: version,
      locator,
      ...(isNonEmptyString(envelope.claim["id"])
        ? { claimId: envelope.claim["id"] as string }
        : {}),
      aClaimSha256: hashCanon(envelope.claim),
      diagnostics: evaluation.diagnostics,
    };

    if (evaluation.primary.kind === "candidate" && evaluation.frame !== undefined) {
      candidateRows.push(evaluation.frame);
      dispositions.push({
        ...base,
        primaryOutcome: "candidate",
        primaryStage: "all_checks_passed",
        primaryReason: null,
        candidateOrdinal: candidateRows.length,
        candidateRowSha256: hashCanon(evaluation.frame),
      });
      continue;
    }

    const primary = evaluation.primary as Exclude<Evaluation["primary"], { kind: "candidate" }>;
    dispositions.push({
      ...base,
      primaryOutcome: primary.kind === "quarantine" ? "quarantined" : "excluded",
      primaryStage: primary.stage,
      primaryReason: primary.code,
      candidateOrdinal: null,
      candidateRowSha256: null,
    });
    if (primary.kind === "quarantine") {
      quarantine.push({
        ...base,
        primaryStage: primary.stage,
        primaryReason: primary.code,
      });
    }
  }

  const candidateRowsText = toJsonl(candidateRows);
  const dispositionsText = toJsonl(dispositions);
  const quarantineText = toJsonl(quarantine);
  const excludedCount = dispositions.filter((d) => d.primaryOutcome === "excluded").length;
  const quarantinedCount = dispositions.filter((d) => d.primaryOutcome === "quarantined").length;
  const manifest: BManifest = {
    stage: "candidate",
    schemaVersion: D5_CANDIDATE_SCHEMA_VERSION,
    transformationVersion: version,
    e2ConsumerSchemaVersion: D5_E2_CONSUMER_SCHEMA_VERSION,
    aManifestSha256: hashCanon(a.manifest),
    aClaimsSha256: a.manifest.claimsSha256,
    aDispatchesSha256: a.manifest.dispatchesSha256,
    candidateRowsSha256: hashText(candidateRowsText),
    dispositionsSha256: hashText(dispositionsText),
    quarantineSha256: hashText(quarantineText),
    occurrenceCount: a.envelopes.length,
    candidateCount: candidateRows.length,
    excludedCount,
    quarantinedCount,
    orderingRule: "A locator ascending; canonical JSON tie-break",
  };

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

/** Exposed for tests that assert the exact canonical bytes of a single record. */
export { canonicalJson };
