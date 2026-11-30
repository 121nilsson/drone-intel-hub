import { z } from "zod";
import { digest, uuid } from "../provenance/contract.ts";

export const captureSchemaVersion = "dispatch-capture-1.0.0";
export const projectionVersion = "dispatch-capture-projection-1.0.0";
export const captureEventVersion = "dispatch-capture-event-1.0.0";
export const captureOrigin = "sources:sync/scheduled";
export const captureLogPrefix = "[dispatch-capture] ";
export const captureEventLimit = 1024;

export const captureUuid = uuid;
export const captureDigest = digest;
export const captureTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine((value) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
  });

export const captureIdentity = z
  .object({
    schemaVersion: z.literal(captureSchemaVersion),
    projectionVersion: z.literal(projectionVersion),
    origin: z.literal(captureOrigin),
    captureId: captureUuid,
    epochId: captureUuid,
    attemptId: captureUuid,
    capturedAt: captureTime,
  })
  .strict();

export const dispatchCapture = captureIdentity.extend({
  originalTextDigest: captureDigest,
  projectionDigest: captureDigest,
});
export type DispatchCaptureV1 = z.infer<typeof dispatchCapture>;

export const dispatchCaptureEvent = captureIdentity.extend({
  eventVersion: z.literal(captureEventVersion),
  event: z.literal("capture_emitted"),
  producer: z.literal("application_declaration"),
  acceptance: z.literal("optimistic_cache"),
  projectionDigest: captureDigest,
  rowRef: captureDigest,
});
export type DispatchCaptureEventV1 = z.infer<typeof dispatchCaptureEvent>;
