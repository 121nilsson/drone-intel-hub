import {
  captureEventLimit,
  captureLogPrefix,
  captureTime,
  dispatchCaptureEvent,
} from "./capture-contract.ts";
import {
  captureStream,
  nanoTime,
  receiptRecord,
  receiptVersion,
  type DispatchReceiptV1,
} from "./capture-evidence.ts";
import { dispatchSha256 } from "./capture-projection.ts";
import { parseJsonBytes } from "../provenance/admission.ts";

export const maxDispatchLogBytes = 2 * 1024 * 1024;
const maxDispatchEvents = 1000;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Timestamped Docker stdout excerpt supplied by the operator. Coverage is always partial. */
export function retainDispatchExcerpt(input: Uint8Array, streamInput: unknown, observedAt: string) {
  if (input.length > maxDispatchLogBytes)
    throw new Error("dispatch log excerpt exceeds byte limit");
  const stream = captureStream.parse(streamInput);
  captureTime.parse(observedAt);
  const bytes = new Uint8Array(input);
  const lastLineEnd = bytes.lastIndexOf(10);
  const truncated = bytes.length > 0 && lastLineEnd !== bytes.length - 1;
  const excerptDigest = dispatchSha256(bytes);
  const records = new Map<
    string,
    Pick<DispatchReceiptV1, "dockerTimestamp" | "lineDigest" | "event">
  >();
  let malformedCaptureLines = 0;
  for (const line of decoder.decode(bytes.subarray(0, lastLineEnd + 1)).split("\n")) {
    const separator = line.indexOf(" ");
    const body = line.slice(separator + 1);
    if (!body.startsWith(captureLogPrefix) && !line.startsWith(captureLogPrefix)) continue;
    try {
      if (line.length > captureEventLimit + 31) throw new Error();
      const dockerTimestamp = nanoTime.parse(line.slice(0, separator));
      const json = body.slice(captureLogPrefix.length);
      const event = dispatchCaptureEvent.parse(parseJsonBytes(new TextEncoder().encode(json)));
      // Canonical framing rejects extra fields, duplicate members and terminal control characters.
      if (JSON.stringify(event) !== json) throw new Error();
      const lineDigest = dispatchSha256(line);
      records.set(lineDigest, { dockerTimestamp, lineDigest, event });
    } catch {
      malformedCaptureLines++;
    }
    if (records.size > maxDispatchEvents)
      throw new Error("dispatch log excerpt exceeds event limit");
  }
  const excerptStatus = truncated ? "truncated" : "framed";
  return {
    coverage: "partial" as const,
    excerptStatus,
    malformedCaptureLines,
    excerptDigest,
    receipts: [...records.values()].map((record) =>
      receiptRecord.parse({
        schemaVersion: receiptVersion,
        authority: "operator_observation",
        observer: "dispatch-capture-retainer@1.0.0",
        observedAt,
        stream,
        coverage: "partial",
        excerptStatus,
        malformedCaptureLines,
        excerptDigest,
        ...record,
      }),
    ),
  };
}
