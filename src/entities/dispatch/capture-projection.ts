import { z } from "zod";
import { captureIdentity, captureTime, captureDigest, captureUuid } from "./capture-contract.ts";
import { format, sha256 as dispatchSha256 } from "../provenance/contract.ts";
export { dispatchSha256 };

const isUnicodeText = (value: string) => !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
const storedString = (max: number, min = 1) => z.string().min(min).max(max).refine(isUnicodeText);

export const dispatchLookupId = storedString(4096);
const projectionFields = z.object({
  id: dispatchLookupId,
  sourceId: storedString(1024),
  externalId: storedString(3072),
  url: storedString(8192, 0),
  createdAt: captureTime,
  publishedAt: storedString(256, 0).nullish(),
  contentHash: format(/^(?:[a-f0-9]{16})?$/).nullish(),
  duplicateOf: dispatchLookupId.nullish(),
});

const projectionMarker = captureIdentity.extend({
  originalTextDigest: captureDigest,
  projectionDigest: captureDigest.optional(),
});

/** JSON array of v1 fields, encoded as UTF-8 by SHA-256. No Unicode or line-ending normalization. */
export function canonicalDispatchProjection(fields: unknown, marker: unknown): string {
  const d = projectionFields.parse(fields);
  const c = projectionMarker.parse(marker);
  if (d.id !== `${d.sourceId}|${d.externalId}`) throw new Error("dispatch identity mismatch");
  return JSON.stringify([
    c.projectionVersion,
    c.schemaVersion,
    c.origin,
    c.captureId,
    c.epochId,
    c.attemptId,
    c.capturedAt,
    d.id,
    d.sourceId,
    d.externalId,
    d.url,
    d.createdAt,
    d.publishedAt ?? null,
    d.contentHash ?? null,
    d.duplicateOf ?? null,
    c.originalTextDigest,
  ]);
}

export function dispatchRowRef(id: string, captureId: string): string {
  return dispatchSha256(
    JSON.stringify([
      "dispatch-capture-row-ref-1.0.0",
      captureUuid.parse(captureId),
      dispatchLookupId.parse(id),
    ]),
  );
}

/** The collector's Unicode text, encoded as UTF-8. Upstream response bytes may differ. */
export function dispatchTextDigest(text: string): string {
  if (!isUnicodeText(text)) throw new Error("invalid dispatch text");
  return dispatchSha256(text);
}
