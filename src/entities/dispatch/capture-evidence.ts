import { z } from "zod";
import {
  captureDigest,
  captureLogPrefix,
  captureTime,
  captureUuid,
  dispatchCaptureEvent,
} from "./capture-contract.ts";
import { dispatchSha256 } from "./capture-projection.ts";
import { containerId, engineId, format } from "../provenance/contract.ts";

export const receiptVersion = "dispatch-capture-receipt-1.0.0";
export const rowVersion = "dispatch-capture-row-observation-1.0.0";
export const policyVersion = "dispatch-capture-policy-1.0.0";
export const nanoTime = format(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z$/).refine(
  (value) => captureTime.safeParse(`${value.slice(0, 23)}Z`).success,
);

const streamScope = z.object({ engineId, containerId }).strict();
export const captureStream = streamScope.extend({ kind: z.literal("docker_timestamped_stdout") });
export const receiptRecord = z
  .object({
    schemaVersion: z.literal(receiptVersion),
    authority: z.literal("operator_observation"),
    observer: z.literal("dispatch-capture-retainer@1.0.0"),
    observedAt: captureTime,
    stream: captureStream,
    coverage: z.literal("partial"),
    excerptStatus: z.enum(["framed", "truncated"]),
    malformedCaptureLines: z
      .number()
      .int()
      .min(0)
      .max(2 * 1024 * 1024),
    excerptDigest: captureDigest,
    dockerTimestamp: nanoTime,
    lineDigest: captureDigest,
    event: dispatchCaptureEvent,
  })
  .strict()
  .refine(
    (record) =>
      record.lineDigest ===
      dispatchSha256(
        `${record.dockerTimestamp} ${captureLogPrefix}${JSON.stringify(record.event)}`,
      ),
  );
export type DispatchReceiptV1 = z.infer<typeof receiptRecord>;

const clusterId = format(/^[1-9][0-9]{0,19}$/);
const sqlName = format(/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/);
export const datasetProfile = z
  .object({
    id: captureUuid,
    clusterId,
    database: sqlName,
    role: sqlName,
    host: format(/^[a-z0-9][a-z0-9.-]{0,252}$/),
    port: z.number().int().min(1).max(65535),
  })
  .strict();
export type DispatchDatasetV1 = z.infer<typeof datasetProfile>;

export function dispatchDatasetDigest(d: DispatchDatasetV1): string {
  return dispatchSha256(
    JSON.stringify([policyVersion, d.id, d.clusterId, d.database, d.role, d.host, d.port]),
  );
}

const captureFields = z.discriminatedUnion("state", [
  z.object({ state: z.literal("missing") }).strict(),
  z.object({ state: z.literal("invalid") }).strict(),
  z.object({ state: z.literal("unavailable") }).strict(),
  z
    .object({
      state: z.literal("present"),
      captureId: captureUuid,
      epochId: captureUuid,
      attemptId: captureUuid,
      capturedAt: captureTime,
      projectionDigest: captureDigest,
      reconstructedDigest: captureDigest.nullable(),
      declaredTextDigest: captureDigest,
      observedTextDigest: captureDigest.nullable(),
    })
    .strict(),
]);
const rowFound = z
  .object({
    state: z.literal("found"),
    revision: format(/^(?:0|[1-9][0-9]{0,18})$/),
    mirror: z.enum(["consistent", "conflicting", "unavailable"]),
    capture: captureFields,
  })
  .strict();
const noRow = z
  .object({
    state: z.enum([
      "absent",
      "read_timeout",
      "read_failed",
      "dataset_mismatch",
      "read_only_unconfirmed",
      "role_can_write",
    ]),
  })
  .strict();

export const observedDispatchRowRecord = z
  .union([rowFound, noRow])
  .refine(
    (row) =>
      row.state !== "found" ||
      (row.capture.state === "unavailable") === (row.mirror === "unavailable"),
  );

export const rowObservationRecord = z
  .object({
    schemaVersion: z.literal(rowVersion),
    authority: z.literal("operator_observation"),
    observer: z.literal("dispatch-postgres-readonly@1.0.0"),
    observedAt: captureTime,
    datasetId: captureUuid,
    datasetBinding: captureDigest,
    receiptDigest: captureDigest,
    captureId: captureUuid,
    epochId: captureUuid,
    rowRef: captureDigest,
    projectionComparison: z.enum(["match", "mismatch", "unavailable"]),
    row: observedDispatchRowRecord,
  })
  .strict();
export type DispatchRowObservationV1 = z.infer<typeof rowObservationRecord>;
export type ObservedDispatchRow = DispatchRowObservationV1["row"];

export const captureEvidenceKind = z.enum(["receipt", "row"]);
export type CaptureEvidenceKind = z.infer<typeof captureEvidenceKind>;
export const dispatchCapturePolicy = z
  .object({
    schemaVersion: z.literal(policyVersion),
    authority: z.literal("operator_observation"),
    datasets: z.array(datasetProfile),
    enrollments: z.array(
      z
        .object({
          epochId: captureUuid,
          datasetId: captureUuid,
          streams: z
            .array(
              streamScope.extend({ clock: z.literal("continuous_docker_host_utc").optional() }),
            )
            .nonempty(),
        })
        .strict(),
    ),
    pins: z.array(z.object({ kind: captureEvidenceKind, digest: captureDigest }).strict()),
    revokedDigests: z.array(captureDigest).optional(),
  })
  .strict()
  .superRefine((policy, ctx) => {
    const ids = new Set(policy.datasets.map(({ id }) => id));
    const instances = new Set(
      policy.datasets.map(({ clusterId, database }) => JSON.stringify([clusterId, database])),
    );
    const endpoints = new Set(
      policy.datasets.map(({ host, port, database }) => JSON.stringify([host, port, database])),
    );
    const epochs = new Set(policy.enrollments.map(({ epochId }) => epochId));
    if (
      ids.size !== policy.datasets.length ||
      instances.size !== policy.datasets.length ||
      endpoints.size !== policy.datasets.length ||
      epochs.size !== policy.enrollments.length ||
      policy.enrollments.some(({ datasetId }) => !ids.has(datasetId))
    )
      ctx.addIssue({ code: "custom", message: "ambiguous dataset enrollment" });
  });
export type DispatchCapturePolicyV1 = z.infer<typeof dispatchCapturePolicy>;

export function receiptDataset(policy: DispatchCapturePolicyV1, receipt: DispatchReceiptV1) {
  const { event, stream } = receipt;
  const enrollment = policy.enrollments.find(
    ({ epochId, streams }) =>
      epochId === event.epochId &&
      streams.some(
        ({ engineId, containerId }) =>
          engineId === stream.engineId && containerId === stream.containerId,
      ),
  );
  return policy.datasets.find(({ id }) => enrollment?.datasetId === id);
}
