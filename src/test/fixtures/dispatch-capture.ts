import {
  captureEventVersion,
  captureOrigin,
  captureSchemaVersion,
  projectionVersion,
  type DispatchCaptureEventV1,
  type DispatchCaptureV1,
} from "@/entities/dispatch/capture-contract";
import {
  canonicalDispatchProjection,
  dispatchRowRef,
  dispatchSha256,
  dispatchTextDigest,
} from "@/entities/dispatch/capture-projection";
import type { RawDispatch } from "@/entities/dispatch/types";

export const fixtureId = (id: number) =>
  `12345678-1000-4000-8000-${id.toString(16).padStart(12, "0")}`;
export const captureId = fixtureId(201);
export const epochId = fixtureId(202);
export const attemptId = fixtureId(203);
export const capturedAt = "2026-03-01T10:01:02.000Z";
export const observedAt = "2026-03-01T10:02:25.000Z";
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
