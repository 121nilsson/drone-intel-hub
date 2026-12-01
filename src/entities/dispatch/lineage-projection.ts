import { z } from "zod";
import { canonicalJsonStringify } from "../drone/claim-fingerprint.ts";
import { captureTime, captureUuid } from "./capture-contract.ts";
import {
  dispatchLookupId,
  dispatchRowRef,
  dispatchSha256,
  dispatchTextDigest,
} from "./capture-projection.ts";
import {
  candidateStatus,
  outputFields,
  storedCandidateAttempt,
  storedClaimLineage,
  storedDispatchAttempt,
  type LineageSnapshot,
  type ObservedOccurrence,
  type OccurrenceKey,
} from "./lineage-observation.ts";

type Doc = Record<string, unknown>;
export const documentShape = z.record(z.unknown());
const documentSpecs = z.array(documentShape);
const digest = (captureId: string, subject: string, ...parts: unknown[]) =>
  dispatchSha256(
    canonicalJsonStringify(["claim-lineage-projection-1.0.0", captureId, subject, ...parts]),
  );
const droneRef = (captureId: string, droneId: string) => digest(captureId, "drone", droneId);
const specRef = (captureId: string, droneId: string, key: string) =>
  digest(captureId, "drone_spec", droneId, key);
const keyRef = (captureId: string, key: string) => digest(captureId, "extracted_key", key);
const opaqueRowRef = (captureId: string, id: unknown) => {
  const parsed = dispatchLookupId.safeParse(id);
  return parsed.success ? dispatchRowRef(parsed.data, captureId) : null;
};

export function occurrenceRef(captureId: string, claim: OccurrenceKey) {
  return {
    droneRef: droneRef(captureId, claim.droneId),
    specRef: specRef(captureId, claim.droneId, claim.specKey),
    claimId: claim.claimId,
  };
}

const missing = { state: "missing" } as const;
const invalid = { state: "invalid" } as const;
const present = <T>(value: T) => ({ state: "present" as const, value });

type Attempt = z.infer<typeof storedCandidateAttempt>;
function attemptProjection(
  captureId: string,
  { dispatchId, ...attempt }: Omit<Attempt, "outcome" | "writeIntent">,
) {
  return { ...attempt, rowRef: dispatchRowRef(dispatchId, captureId) };
}

export function projectDispatchLineage(
  captureId: string,
  candidateId: string,
  row: LineageSnapshot["dispatch"]["row"],
  bytesDigest: string | null,
  data: Doc | null,
  columnStatus: string | undefined,
): LineageSnapshot["dispatch"] {
  const listed = z.array(captureUuid).max(256).safeParse(data?.["candidateIds"]);
  const base = {
    row,
    bytesDigest,
    statusMirror: !data
      ? ("unavailable" as const)
      : data["status"] === columnStatus
        ? ("consistent" as const)
        : ("conflicting" as const),
    isProcessed: data?.["status"] === "processed",
    reanalysisPending: data?.["reanalyze"] === true || data?.["status"] === "pending",
    duplicateStub: data?.["status"] === "duplicate" || typeof data?.["duplicateOf"] === "string",
    outputIdListed: listed.data?.includes(candidateId) ?? false,
    outputListMatches: null,
  };
  if (!data || !Object.hasOwn(data, "processingLineage")) return { ...base, lineage: missing };
  const parsed = storedDispatchAttempt.safeParse(data["processingLineage"]);
  if (!parsed.success) return { ...base, lineage: invalid };
  const { result, outputs, ...attempt } = parsed.data;
  const disposition = outputs.find((output) => output.candidateId === candidateId);
  if (
    (result !== "processed" && outputs.length > 0) ||
    new Set(outputs.map((output) => output.candidateId)).size !== outputs.length ||
    outputs.some(
      ({ outcome, writeIntent }) => !outputFields.safeParse({ outcome, writeIntent }).success,
    )
  )
    return { ...base, lineage: invalid };
  return {
    ...base,
    outputListMatches:
      result !== "processed"
        ? null
        : Boolean(
            listed.success &&
            listed.data.length === outputs.length &&
            outputs.every((output) => listed.data.includes(output.candidateId)),
          ),
    lineage: present({
      attempt: attemptProjection(captureId, attempt),
      result,
      selectedOutput: disposition
        ? {
            candidateId,
            disposition: { outcome: disposition.outcome, writeIntent: disposition.writeIntent },
          }
        : null,
    }),
  };
}

const valueFields = z.object({
  value: z.union([z.number().finite(), z.string()]),
  raw: z.string().optional(),
  evidence: z.string().optional(),
  sourceUnit: z.string().optional(),
  sourceUnitBasis: z.string().optional(),
  normalized: documentShape.optional(),
});
function payload(captureId: string, data: Doc, source: string) {
  const parsed = valueFields.safeParse(data);
  if (!parsed.success) return null;
  const { value, raw, evidence, sourceUnit, sourceUnitBasis, normalized } = parsed.data;
  return digest(
    captureId,
    "spec_payload",
    source,
    value,
    raw || null,
    evidence || null,
    sourceUnit || null,
    sourceUnitBasis || null,
    normalized ?? null,
  );
}

type CandidateProjection = NonNullable<
  Extract<LineageSnapshot["candidate"], { state: "found" }>["projection"]
>;
export function projectCandidate(captureId: string, data: Doc): CandidateProjection | null {
  const status = candidateStatus.safeParse(data["status"]);
  if (!status.success) return null;
  const rawMarker = storedCandidateAttempt.safeParse(data["processingLineage"]);
  let lineage: CandidateProjection["lineage"] = Object.hasOwn(data, "processingLineage")
    ? invalid
    : missing;
  if (rawMarker.success) {
    const { outcome, writeIntent, ...attempt } = rawMarker.data;
    const disposition = outputFields.safeParse({ outcome, writeIntent });
    if (disposition.success)
      lineage = present({
        attempt: attemptProjection(captureId, attempt),
        disposition: disposition.data,
      });
  }
  const target = dispatchLookupId.safeParse(data["resolvedInto"]);
  let rawTextDigest: string | null = null;
  try {
    if (typeof data["raw"] === "string" && data["raw"].length > 0)
      rawTextDigest = dispatchTextDigest(data["raw"]);
  } catch {
    // The operator cannot replay malformed or stripped text.
  }
  const extracted = documentShape.safeParse(data["extraction"]);
  const specList = documentSpecs.max(256).safeParse(extracted.data?.["specs"]);
  let specs: CandidateProjection["specs"] = null;
  if (typeof data["source"] === "string" && specList.success) {
    const source = data["source"];
    const projected = specList.data.map((spec) => {
      const key = dispatchLookupId.safeParse(spec["key"]);
      const hash = payload(captureId, spec, source);
      return key.success && hash ? { keyRef: keyRef(captureId, key.data), payload: hash } : null;
    });
    if (projected.every((entry) => entry !== null)) specs = projected;
  }
  return {
    rowRef: opaqueRowRef(captureId, data["dispatchId"]),
    rawTextDigest,
    lineage,
    status: status.data,
    targetDroneRef: target.success ? droneRef(captureId, target.data) : null,
    resolvedBy:
      data["resolvedBy"] === "auto" || data["resolvedBy"] === "analyst" ? data["resolvedBy"] : null,
    specs,
  };
}

type Occurrence = Extract<ObservedOccurrence["row"], { state: "found" }>["occurrence"];
type ClaimProjection = Extract<Occurrence, { state: "present" }>["value"];
function projectClaim(
  captureId: string,
  selector: OccurrenceKey,
  claim: Doc,
  specClaims: readonly Doc[],
  claimIdUniqueOnDrone: boolean,
  storedSemantic: unknown,
): Occurrence {
  const hash =
    typeof claim["source"] === "string" ? payload(captureId, claim, claim["source"]) : null;
  if (!hash) return invalid;
  const rowRef = opaqueRowRef(captureId, claim["sourceId"]);
  const semantic = dispatchLookupId.safeParse(storedSemantic);
  const semanticRef = semantic.success ? digest(captureId, "semantic", semantic.data) : null;
  const review = documentShape.safeParse(claim["review"]).data;
  const analyst = claim["extractionEngine"] === "analyst";
  const isMoved =
    review?.["verdict"] === "rejected" &&
    (review["issue"] === "attribute" || review["issue"] === "system");
  const isFiled =
    analyst &&
    (Object.hasOwn(claim, "movedFrom") ||
      Object.hasOwn(claim, "movedFromMoveId") ||
      Object.hasOwn(claim, "movedFromDroneId"));
  const kind = isFiled
    ? "analyst_filed"
    : isMoved
      ? "original_misfiled"
      : analyst
        ? "analyst_authored"
        : rowRef
          ? "post_derived"
          : "unattributed";
  const parsed = storedClaimLineage.safeParse(claim["processingLineage"]);
  const lineage: ClaimProjection["lineage"] = parsed.success
    ? present({
        attempt: attemptProjection(captureId, parsed.data.attempt),
        candidateId: parsed.data.candidateId,
        claimId: parsed.data.claimId,
        application: parsed.data.application,
        droneRef: droneRef(captureId, parsed.data.droneId),
        specRef: specRef(captureId, parsed.data.droneId, parsed.data.specKey),
        extractedKeyRef: keyRef(captureId, parsed.data.extractedKey),
        semanticRef: digest(captureId, "semantic", parsed.data.semantic),
      })
    : Object.hasOwn(claim, "processingLineage")
      ? invalid
      : missing;

  let movedReview: ClaimProjection["movedReview"] = missing;
  let restoredMoveIdentity = false;
  if (isMoved) {
    const system = review["issue"] === "system";
    const toDrone = dispatchLookupId.safeParse(
      system ? review["movedToDroneId"] : selector.droneId,
    );
    const toSpec = dispatchLookupId.safeParse(review["movedTo"]);
    const at = captureTime.safeParse(review["at"]);
    const claimId = selector.claimId;
    const expectedMove =
      claimId && toDrone.success && toSpec.success
        ? system
          ? `system:${claimId}|${toDrone.data}|${toSpec.data}`
          : `attribute:${claimId}|${toSpec.data}`
        : null;
    if (expectedMove && claimId && review["moveId"] !== undefined) {
      if (typeof review["moveId"] === "string" && review["by"] === "analyst" && at.success) {
        const previousId = captureUuid.safeParse(
          review["moveId"].split(":")[1]?.split("|")[0],
        ).data;
        restoredMoveIdentity = Boolean(
          previousId &&
          previousId !== claimId &&
          review["moveId"].replace(previousId, claimId) === expectedMove,
        );
      }
      movedReview =
        review["moveId"] === expectedMove &&
        review["by"] === "analyst" &&
        at.success &&
        toDrone.success &&
        toSpec.success &&
        (system ? toDrone.data !== selector.droneId : toSpec.data !== selector.specKey)
          ? present({
              moveRef: digest(captureId, "move", expectedMove),
              system,
              targetDroneRef: droneRef(captureId, toDrone.data),
              targetSpecRef: specRef(captureId, toDrone.data, toSpec.data),
              at: at.data,
            })
          : restoredMoveIdentity
            ? missing
            : invalid;
    }
  }
  let filedFrom: ClaimProjection["filedFrom"] = missing;
  if (isFiled) {
    const move = dispatchLookupId.safeParse(claim["movedFromMoveId"]);
    const from = dispatchLookupId.safeParse(claim["movedFromDroneId"] ?? selector.droneId);
    const sourceClaimId = captureUuid.safeParse(claim["movedFrom"]);
    if (move.success && from.success) {
      const at = captureTime.safeParse(review?.["at"]).data ?? null;
      const ambiguous = specClaims.some((other) => {
        if (other === claim || other["movedFromMoveId"] !== move.data) return false;
        const otherReview = documentShape.safeParse(other["review"]).data;
        const otherAt = captureTime.safeParse(otherReview?.["at"]).data;
        return otherAt === undefined || otherAt === at;
      });
      filedFrom = present({
        moveRef: digest(captureId, "move", move.data),
        sourceDroneRef: droneRef(captureId, from.data),
        sourceClaimId: sourceClaimId.success ? sourceClaimId.data : null,
        at,
        uniqueAtTime: !ambiguous,
      });
    } else if (claim["movedFromMoveId"] !== undefined) filedFrom = invalid;
  }
  return present({
    kind,
    rowRef,
    semanticRef,
    payload: hash,
    lineage,
    claimIdUniqueOnDrone,
    restoredMoveIdentity,
    movedReview,
    filedFrom,
  });
}

export function projectOccurrence(
  captureId: string,
  selector: OccurrenceKey,
  data: Doc,
): Occurrence {
  if (data["id"] !== selector.droneId) return invalid;
  const specs = documentSpecs.safeParse(data["specs"]);
  if (!specs.success) return invalid;
  const targetSpecs = specs.data.filter(({ key }) => key === selector.specKey);
  const matches = (claim: Doc) =>
    selector.claimId === null
      ? claim["id"] === undefined || claim["id"] === null
      : claim["id"] === selector.claimId;
  if (targetSpecs.length > 1) return { state: "ambiguous" };
  if (!targetSpecs.length) return { state: "absent" };
  const selected = documentSpecs.safeParse(targetSpecs[0]?.["claims"]);
  if (!selected.success) return invalid;
  const claims = selected.data.filter(matches);
  if (claims.length > 1) return { state: "ambiguous" };
  if (!claims.length) return { state: "absent" };
  let matchingCount = 0;
  for (const spec of specs.data) {
    const list = documentSpecs.safeParse(spec["claims"]);
    if (!list.success) return invalid;
    matchingCount += list.data.filter(matches).length;
  }
  return projectClaim(
    captureId,
    selector,
    claims[0]!,
    selected.data,
    selector.claimId !== null && matchingCount === 1,
    targetSpecs[0]?.["semantic"],
  );
}
