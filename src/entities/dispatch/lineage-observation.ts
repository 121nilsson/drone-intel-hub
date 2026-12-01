import { z } from "zod";
import { captureDigest, captureTime, captureUuid } from "./capture-contract.ts";
import { observedDispatchRowRecord } from "./capture-evidence.ts";
import { dispatchLookupId } from "./capture-projection.ts";

export const lineageObservationVersion = "claim-lineage-observation-1.0.0";
export const lineagePolicy = z
  .object({
    schemaVersion: z.literal("claim-lineage-policy-1.0.0"),
    authority: z.literal("operator_observation"),
    pins: z.array(captureDigest).max(10_000),
    revokedDigests: z.array(captureDigest).max(10_000),
  })
  .strict();
export type LineagePolicyV1 = z.infer<typeof lineagePolicy>;

const occurrenceKey = z
  .object({
    droneId: dispatchLookupId,
    specKey: dispatchLookupId,
    claimId: captureUuid.nullable(),
  })
  .strict();
export const lineageSelector = z
  .object({
    dispatchId: dispatchLookupId,
    candidateId: captureUuid,
    claim: occurrenceKey.optional(),
    movePeer: occurrenceKey.optional(),
  })
  .strict()
  .refine(
    ({ claim, movePeer }) =>
      !movePeer ||
      (claim &&
        (claim.droneId !== movePeer.droneId ||
          claim.specKey !== movePeer.specKey ||
          claim.claimId !== movePeer.claimId)),
  );
export type LineageSelector = z.infer<typeof lineageSelector>;
export type OccurrenceKey = z.infer<typeof occurrenceKey>;

const attemptFields = z
  .object({
    schemaVersion: z.literal("dispatch-processing-attempt-1.0.0"),
    captureId: captureUuid,
    epochId: captureUuid,
    attemptId: captureUuid,
    mode: z.enum(["initial", "reanalysis"]),
    execution: z.literal("unavailable"),
  })
  .strict();
export const storedAttempt = attemptFields.extend({ dispatchId: dispatchLookupId });
export const observedAttempt = attemptFields.extend({ rowRef: captureDigest });
export const outputFields = z
  .object({
    outcome: z.enum(["queued", "discarded", "merged", "promoted"]),
    writeIntent: z.enum(["queued", "none"]),
  })
  .strict()
  .refine(({ outcome, writeIntent }) => writeIntent !== "none" || outcome === "discarded");
const output = z.object({ candidateId: captureUuid, disposition: outputFields }).strict();
const processingResult = z.enum(["processed", "irrelevant", "failed"]);
export const storedDispatchAttempt = storedAttempt
  .extend({
    result: processingResult,
    outputs: z
      .array(
        z
          .object({
            candidateId: captureUuid,
            outcome: z.enum(["queued", "discarded", "merged", "promoted"]),
            writeIntent: z.enum(["queued", "none"]),
          })
          .strict(),
      )
      .max(256),
  })
  .strict();
export const storedCandidateAttempt = storedAttempt
  .extend({
    outcome: z.enum(["queued", "discarded", "merged", "promoted"]),
    writeIntent: z.enum(["queued", "none"]),
  })
  .strict();
const occurrenceApplication = z.enum(["processing", "later_resolution"]);
export const storedClaimLineage = z
  .object({
    schemaVersion: z.literal("claim-processing-occurrence-1.0.0"),
    attempt: storedAttempt,
    candidateId: captureUuid,
    claimId: captureUuid,
    application: occurrenceApplication,
    droneId: dispatchLookupId,
    specKey: dispatchLookupId,
    extractedKey: dispatchLookupId,
    semantic: dispatchLookupId,
  })
  .strict();

const revision = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/);
const storedRow = z.object({ revision, bytesDigest: captureDigest.nullable() }).strict();
const missing = z.object({ state: z.enum(["missing", "invalid"]) }).strict();
const marker = <T extends z.ZodTypeAny>(value: T) =>
  z.union([missing, z.object({ state: z.literal("present"), value }).strict()]);
const status = z.enum(["pending", "promoted", "merged", "discarded"]);
export const candidateStatus = status;
const candidateSpec = z
  .object({
    keyRef: captureDigest,
    payload: captureDigest,
  })
  .strict();
const candidateProjection = z
  .object({
    rowRef: captureDigest.nullable(),
    rawTextDigest: captureDigest.nullable(),
    lineage: marker(z.object({ attempt: observedAttempt, disposition: outputFields }).strict()),
    status,
    targetDroneRef: captureDigest.nullable(),
    resolvedBy: z.enum(["auto", "analyst"]).nullable(),
    specs: z.array(candidateSpec).max(256).nullable(),
  })
  .strict();
const candidateRow = z.union([
  z.object({ state: z.literal("absent") }).strict(),
  storedRow.extend({
    state: z.literal("found"),
    mirror: z.enum(["consistent", "conflicting", "unavailable"]),
    projection: candidateProjection.nullable(),
  }),
]);

const occurrenceRef = z
  .object({
    droneRef: captureDigest,
    specRef: captureDigest,
    claimId: captureUuid.nullable(),
  })
  .strict();
const movedReview = z
  .object({
    moveRef: captureDigest,
    system: z.boolean(),
    targetDroneRef: captureDigest,
    targetSpecRef: captureDigest,
    at: captureTime,
  })
  .strict();
const filedFrom = z
  .object({
    moveRef: captureDigest,
    sourceDroneRef: captureDigest,
    sourceClaimId: captureUuid.nullable(),
    at: captureTime.nullable(),
    uniqueAtTime: z.boolean(),
  })
  .strict();
const claimProjection = z
  .object({
    kind: z.enum([
      "post_derived",
      "analyst_authored",
      "original_misfiled",
      "analyst_filed",
      "unattributed",
    ]),
    rowRef: captureDigest.nullable(),
    semanticRef: captureDigest.nullable(),
    payload: captureDigest,
    lineage: marker(
      z
        .object({
          attempt: observedAttempt,
          candidateId: captureUuid,
          claimId: captureUuid,
          application: occurrenceApplication,
          droneRef: captureDigest,
          specRef: captureDigest,
          extractedKeyRef: captureDigest,
          semanticRef: captureDigest,
        })
        .strict(),
    ),
    // The legacy move identifiers are only scoped to the source drone, without a spec key.
    claimIdUniqueOnDrone: z.boolean(),
    restoredMoveIdentity: z.boolean(),
    movedReview: marker(movedReview),
    filedFrom: marker(filedFrom),
  })
  .strict();
export const observedOccurrence = occurrenceRef.extend({
  row: z.union([
    z.object({ state: z.literal("absent") }).strict(),
    storedRow.extend({
      state: z.literal("found"),
      occurrence: z.union([
        z.object({ state: z.literal("present"), value: claimProjection }).strict(),
        z.object({ state: z.enum(["absent", "ambiguous", "invalid", "unavailable"]) }).strict(),
      ]),
    }),
  ]),
});
export type ObservedOccurrence = z.infer<typeof observedOccurrence>;

export const lineageReadFailure = z.enum([
  "read_timeout",
  "read_failed",
  "dataset_mismatch",
  "read_only_unconfirmed",
  "role_can_write",
]);
const dispatchProjection = z
  .object({
    row: observedDispatchRowRecord,
    bytesDigest: captureDigest.nullable(),
    statusMirror: z.enum(["consistent", "conflicting", "unavailable"]),
    isProcessed: z.boolean(),
    reanalysisPending: z.boolean(),
    duplicateStub: z.boolean(),
    outputIdListed: z.boolean(),
    outputListMatches: z.boolean().nullable(),
    lineage: marker(
      z
        .object({
          attempt: observedAttempt,
          result: processingResult,
          selectedOutput: output.nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export const lineageObservation = z
  .object({
    schemaVersion: z.literal(lineageObservationVersion),
    authority: z.literal("operator_observation"),
    observer: z.literal("dispatch-lineage-postgres-readonly@1.0.0"),
    observedAt: captureTime,
    datasetId: captureUuid,
    datasetBinding: captureDigest,
    receiptDigest: captureDigest,
    captureId: captureUuid,
    epochId: captureUuid,
    rowRef: captureDigest,
    candidateId: captureUuid,
    claim: occurrenceRef.nullable(),
    movePeer: occurrenceRef.nullable(),
    snapshot: z.union([
      z.object({ state: lineageReadFailure }).strict(),
      z
        .object({
          state: z.literal("observed"),
          dispatch: dispatchProjection,
          candidate: candidateRow,
          claim: observedOccurrence.nullable(),
          movePeer: observedOccurrence.nullable(),
        })
        .strict(),
    ]),
  })
  .strict()
  .superRefine((entry, ctx) => {
    const { snapshot, claim, movePeer } = entry;
    const matches = (
      scope: z.infer<typeof occurrenceRef> | null,
      actual: ObservedOccurrence | null,
    ) =>
      scope === null
        ? actual === null
        : actual !== null &&
          scope.droneRef === actual.droneRef &&
          scope.specRef === actual.specRef &&
          scope.claimId === actual.claimId;
    if (
      (movePeer && !claim) ||
      (movePeer && JSON.stringify(movePeer) === JSON.stringify(claim)) ||
      (snapshot.state === "observed" &&
        (!matches(claim, snapshot.claim) || !matches(movePeer, snapshot.movePeer)))
    ) {
      ctx.addIssue({ code: "custom", message: "inconsistent occurrence selection" });
    }
  });
export type LineageObservationV1 = z.infer<typeof lineageObservation>;
export type LineageSnapshot = Extract<LineageObservationV1["snapshot"], { state: "observed" }>;
