import { randomUUID } from "node:crypto";
import {
  captureEventLimit,
  captureEventVersion,
  captureLogPrefix,
  captureOrigin,
  captureSchemaVersion,
  captureUuid,
  projectionVersion,
  type DispatchCaptureEventV1,
  type DispatchCaptureV1,
} from "../../../entities/dispatch/capture-contract.ts";
import {
  canonicalDispatchProjection,
  dispatchRowRef,
  dispatchSha256,
  dispatchTextDigest,
} from "../../../entities/dispatch/capture-projection.ts";
import type { RawDispatch } from "../../../entities/dispatch/types";
import { dispatchCaptureEnabled } from "../autonomy/switches.server";
import type { CollectOptions } from "../ingest/collect";

// Object identity stays in the server process. A JSON document from a browser cannot authorize
// enrollment, even if it supplies a syntactically valid capture block.
const authorizedInserts = new WeakMap<RawDispatch, DispatchCaptureV1>();
export const scheduledCaptureFor = (dispatch: RawDispatch) => authorizedInserts.get(dispatch);

type Diagnostic =
  "invalid_epoch" | "emitter_unavailable" | "projection_unavailable" | "emission_unavailable";

function reportDiagnostic(reason: Diagnostic) {
  try {
    console.warn(`[dispatch-capture-diagnostic] ${reason}`);
  } catch {
    // Capture instrumentation must never change collection results.
  }
}

function writeCaptureLine(line: string, unavailable: () => void) {
  const output = process.stdout;
  if (!output.writable || output.writableNeedDrain) {
    unavailable();
    return;
  }
  // Follow the Node Console error-handling pattern without suppressing the write diagnostic.
  // The write callback handles asynchronous failures before the stream emits its error event.
  const ignoreReportedError = () => {};
  try {
    if (output.listenerCount("error") === 0) output.once("error", ignoreReportedError);
    output.write(`${line}\n`, (error) => {
      if (!error) return;
      if (output.listenerCount("error") === 0) output.once("error", ignoreReportedError);
      unavailable();
    });
  } catch {
    unavailable();
  } finally {
    output.removeListener("error", ignoreReportedError);
  }
}

function openEmitter(epochId: string): NonNullable<CollectOptions["prepareCapture"]> {
  const attemptId = randomUUID();
  const reported = new Set<string>();
  const diagnostic = (reason: "projection_unavailable" | "emission_unavailable") => {
    if (reported.has(reason)) return;
    reported.add(reason);
    reportDiagnostic(reason);
  };
  return (dispatch, collectedText) => {
    try {
      const identity = {
        schemaVersion: captureSchemaVersion,
        projectionVersion,
        origin: captureOrigin,
        captureId: randomUUID(),
        epochId,
        attemptId,
        capturedAt: dispatch.createdAt,
      } as const;
      const originalTextDigest = dispatchTextDigest(collectedText);
      const marker = { ...identity, originalTextDigest };
      const projectionDigest = dispatchSha256(canonicalDispatchProjection(dispatch, marker));
      const event: DispatchCaptureEventV1 = {
        ...identity,
        eventVersion: captureEventVersion,
        event: "capture_emitted",
        producer: "application_declaration",
        acceptance: "optimistic_cache",
        projectionDigest,
        rowRef: dispatchRowRef(dispatch.id, identity.captureId),
      };
      const line = `${captureLogPrefix}${JSON.stringify(event)}`;
      if (Buffer.byteLength(line) > captureEventLimit) throw new Error("capture event size");
      const capture = Object.freeze({ ...marker, projectionDigest });
      dispatch.capture = capture;
      authorizedInserts.set(dispatch, capture);
      return () => writeCaptureLine(line, () => diagnostic("emission_unavailable"));
    } catch {
      diagnostic("projection_unavailable");
      return undefined;
    }
  };
}

export function scheduledDispatchCapture(): CollectOptions["prepareCapture"] {
  if (!dispatchCaptureEnabled()) return undefined;
  const epoch = captureUuid.safeParse(process.env["DISPATCH_CAPTURE_EPOCH_ID"]);
  if (!epoch.success) {
    reportDiagnostic("invalid_epoch");
    return undefined;
  }
  try {
    return openEmitter(epoch.data);
  } catch {
    reportDiagnostic("emitter_unavailable");
    return undefined;
  }
}
