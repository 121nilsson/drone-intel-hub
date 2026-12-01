import {
  captureEventVersion,
  captureLogPrefix,
  captureOrigin,
  captureSchemaVersion,
  projectionVersion,
  type DispatchCaptureEventV1,
  type DispatchCaptureV1,
} from "@/entities/dispatch/capture-contract";
import {
  policyVersion,
  type CaptureEvidenceKind,
  type DispatchCapturePolicyV1,
} from "@/entities/dispatch/capture-evidence";
import {
  canonicalDispatchProjection,
  dispatchRowRef,
  dispatchSha256,
  dispatchTextDigest,
} from "@/entities/dispatch/capture-projection";
import { retainDispatchExcerpt } from "@/entities/dispatch/capture-retention";
import type { RawDispatch } from "@/entities/dispatch/types";

export const fixtureId = (id: number) =>
  `12345678-1000-4000-8000-${id.toString(16).padStart(12, "0")}`;
export const captureId = fixtureId(201);
export const epochId = fixtureId(202);
export const attemptId = fixtureId(203);
export const capturedAt = "2026-03-01T10:01:02.000Z";
export const dockerAt = "2026-03-01T10:01:02.012345678Z";
export const observedAt = "2026-03-01T10:02:25.000Z";
export const engineId = "fixture-engine-identity";
export const containerId = "c".repeat(64);
export const replicaId = "d".repeat(64);
export const stream = { kind: "docker_timestamped_stdout", engineId, containerId } as const;
export const dataset = {
  id: fixtureId(204),
  database: "fixture_db",
  role: "fixture_readonly",
  clusterId: "7111111111111111111",
  host: "db.example.test",
  port: 5432,
};

export const rawDispatch: RawDispatch = {
  id: "fixture|private-reference",
  sourceId: "fixture",
  externalId: "private-reference",
  sourceName: "Fixture",
  url: "https://example.test/secret?token=fixture",
  createdAt: capturedAt,
  status: "pending",
  text: "  cafe\u0301 🛩️\r\nRetained text  ",
};

export function captured(dispatch = rawDispatch, id = captureId) {
  const identity = {
    schemaVersion: captureSchemaVersion,
    projectionVersion,
    origin: captureOrigin,
    captureId: id,
    epochId,
    attemptId,
    capturedAt,
  } as const;
  const marker = {
    ...identity,
    originalTextDigest: dispatchTextDigest(dispatch.text),
  };
  const capture: DispatchCaptureV1 = {
    ...marker,
    projectionDigest: dispatchSha256(canonicalDispatchProjection(dispatch, marker)),
  };
  const event: DispatchCaptureEventV1 = {
    ...identity,
    eventVersion: captureEventVersion,
    event: "capture_emitted",
    producer: "application_declaration",
    acceptance: "optimistic_cache",
    projectionDigest: capture.projectionDigest,
    rowRef: dispatchRowRef(dispatch.id, id),
  };
  return { dispatch: { ...dispatch, capture }, event };
}

export const eventLine = (event: unknown, timestamp = dockerAt) =>
  `${timestamp} ${captureLogPrefix}${JSON.stringify(event)}`;
export const receiptFor = (
  event = captured().event,
  container = containerId,
  timestamp = dockerAt,
) =>
  retainDispatchExcerpt(
    Buffer.from(`${eventLine(event, timestamp)}\n`),
    { ...stream, containerId: container },
    observedAt,
  ).receipts[0]!;
export const fixtureEvidence = (kind: CaptureEvidenceKind, record: unknown) => ({
  kind,
  bytes: Buffer.from(`${JSON.stringify(record, null, 2)}\n`),
});
export const policyFor = (
  inputs: ReadonlyArray<ReturnType<typeof fixtureEvidence>> = [],
): DispatchCapturePolicyV1 => ({
  schemaVersion: policyVersion,
  authority: "operator_observation",
  datasets: [dataset],
  enrollments: [
    {
      epochId,
      datasetId: dataset.id,
      streams: [
        { engineId, containerId },
        { engineId, containerId: replicaId },
      ],
    },
  ],
  pins: inputs.map(({ kind, bytes }) => ({ kind, digest: dispatchSha256(bytes) })),
});
