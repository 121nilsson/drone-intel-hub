import type { MonitoredSource } from "@/entities/source/types";
import {
  MIN_CHARS_FOR_DEDUPE,
  SIMHASH_IMPLEMENTATION_VERSION,
  simHash64,
} from "@/entities/dispatch/simhash";
import {
  DISPATCH_PROVENANCE_SCHEMA_VERSION,
  type BuildIdentityProvenance,
  type DispatchProvenance,
  type ExecutionProvenance,
  type RawDispatch,
  type RuntimeEnvironment,
} from "@/entities/dispatch/types";
import { isMediaLed } from "@/entities/dispatch/post-text";
import { TEXT_READER } from "@/shared/infra/sources/content-filters";
import type { FetchedPost } from "@/shared/infra/sources/source-fetch.functions";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { CollectReport } from "@/shared/infra/ingest/ingest-reports";
import { UNAVAILABLE_BUILD_IDENTITY } from "@/shared/infra/build-identity";

export type Fetcher = (
  s: MonitoredSource,
) => Promise<{ ok: true; posts: FetchedPost[] } | { ok: false; error: string }>;

export const dispatchId = (sourceId: string, externalId: string) => `${sourceId}|${externalId}`;

/** Adapter id from the source platform when an adapter did not supply a more precise one. */
export const PLATFORM_ADAPTER: Record<MonitoredSource["platform"], string> = {
  X: "x",
  Telegram: "telegram",
  RSS: "rss",
  Web: "web",
  Bluesky: "bluesky",
};

/**
 * Build the optional forward-provenance block for a newly collected dispatch.
 * Every claim here is declared by the collector, never independently verified.
 */
export function dispatchProvenanceFor(
  post: FetchedPost,
  hashExecution: ExecutionProvenance,
  fingerprint: string | undefined,
  collectedAt: string,
  fallbackAdapterId: string,
): DispatchProvenance {
  const sourceTimestamp = post.provenance?.sourceTimestamp;
  const adapterExecution: ExecutionProvenance = post.provenance?.adapterExecution ?? {
    environment: "unknown",
  };
  const hasTimestampValue =
    sourceTimestamp !== undefined &&
    typeof sourceTimestamp.originalValue === "string" &&
    sourceTimestamp.originalValue.length > 0;
  return {
    schemaVersion: DISPATCH_PROVENANCE_SCHEMA_VERSION,
    adapterId: post.provenance?.adapterId ?? fallbackAdapterId,
    // "captured" is a declared-chain claim, never "verified". A timestamp object without a value
    // or an unknown runtime cannot produce it.
    status:
      hasTimestampValue &&
      adapterExecution.environment !== "unknown" &&
      hashExecution.environment !== "unknown"
        ? "captured"
        : "partial",
    ...(sourceTimestamp !== undefined ? { sourceTimestamp } : {}),
    collectionTimestamp: post.provenance?.collectionTimestamp ?? collectedAt,
    adapterExecution,
    hashExecution,
    ...(fingerprint !== undefined
      ? {
          hash: {
            algorithmId: "simhash64" as const,
            implementationVersion: SIMHASH_IMPLEMENTATION_VERSION,
            input: "collected_post_text" as const,
            evidence: "unverified" as const,
          },
        }
      : {}),
  };
}

/**
 * Stage 1 — network only. Fetch a source and store every new post as a pending dispatch.
 * No AI calls, so it is fast and never blocked by model latency or rate limits.
 *
 * A post that duplicates one already stored is written as a `duplicate` stub: same external id, so
 * it is never re-fetched, text stripped so it is never analysed, and pointing at the canonical
 * dispatch so the archive still shows which sources carried the story. Suppressing them here is
 * what stops one fact from being extracted three times over and recorded as three claim sources in
 * consensus().
 */
export interface CollectOptions {
  /** Environment that computed the fingerprint and stored the dispatch. Browser calls are "client". */
  collectorEnvironment?: RuntimeEnvironment;
  /** Declared build identity of that collector; absent/unavailable in the browser. */
  collectorBuild?: BuildIdentityProvenance;
  /** The scheduled entry point supplies this hook. The returned event follows cache acceptance. */
  prepareCapture?: (dispatch: RawDispatch, collectedText: string) => (() => void) | undefined;
}

export async function collectSource(
  s: MonitoredSource,
  fetcher: Fetcher,
  dispatches: DispatchRepository,
  options: CollectOptions = {},
): Promise<CollectReport> {
  const started = Date.now();
  const res = await fetcher(s);
  if (!res.ok)
    return {
      source: s.name,
      fetched: 0,
      stored: 0,
      duplicates: 0,
      durationMs: Date.now() - started,
      error: res.error,
    };
  const now = new Date().toISOString();
  const hashExecution: ExecutionProvenance = {
    environment: options.collectorEnvironment ?? "unknown",
    build: options.collectorBuild ?? UNAVAILABLE_BUILD_IDENTITY,
  };
  let stored = 0;
  let duplicates = 0;
  // A feed re-serves posts older than the cache window; without this they look new, are inserted,
  // and storage rejects every one of them as a conflict.
  await dispatches.preload?.(res.posts.map((p) => dispatchId(s.id, p.id)));
  for (const p of res.posts) {
    const id = dispatchId(s.id, p.id);
    // URL identity first: the same article republished by another source is one story regardless
    // of how much text each feed served, which is not something the fingerprint below can decide.
    // Checked before the row exists, so the document's own id is not yet in the index.
    const sameUrl = dispatches.duplicateOfUrl?.(p.url, id) ?? null;
    // Only long enough posts are fingerprinted: below MIN_CHARS_FOR_DEDUPE a fingerprint is
    // noise, and short posts are cheap to re-analyse anyway.
    const fingerprint = p.text.length >= MIN_CHARS_FOR_DEDUPE ? simHash64(p.text) : undefined;
    const duplicateOf =
      sameUrl ?? (fingerprint ? (dispatches.duplicateOf?.(fingerprint, p.text) ?? null) : null);
    // An empty fingerprint is not a hash. It keeps the existing storage/dedupe semantics but must
    // never be registered as a produced hash or copied onto a claim's lineage.
    const producedHash =
      fingerprint !== undefined && fingerprint.length > 0 ? fingerprint : undefined;

    // Links only, as the source wrote them; the bytes are fetched later, by their own step.
    const media = (p.media ?? []).map(({ url, kind }) => ({ url, kind }));
    const mediaFields = media.length ? { media } : {};
    const linkFields = p.linksTo?.length ? { linksTo: p.linksTo } : {};
    // A link preview is the linked page's picture, not the post's own: it never makes a post media-led.
    const ownImages = media.filter((m) => m.kind !== "link_preview").length;

    const d: RawDispatch = duplicateOf
      ? {
          id,
          sourceId: s.id,
          sourceName: s.name,
          externalId: p.id,
          url: p.url,
          text: "",
          publishedAt: p.date,
          createdAt: now,
          status: "duplicate",
          contentHash: fingerprint,
          duplicateOf,
          duplicateBy: sameUrl ? "url" : "text",
          ...mediaFields,
          provenance: dispatchProvenanceFor(
            p,
            hashExecution,
            producedHash,
            now,
            PLATFORM_ADAPTER[s.platform],
          ),
        }
      : {
          id,
          sourceId: s.id,
          sourceName: s.name,
          externalId: p.id,
          url: p.url,
          text: p.text,
          publishedAt: p.date,
          createdAt: now,
          status: "pending",
          contentHash: fingerprint,
          ...mediaFields,
          ...linkFields,
          ...(isMediaLed(p.text, ownImages) ? { mediaLed: true } : {}),
          textReader: TEXT_READER,
          provenance: dispatchProvenanceFor(
            p,
            hashExecution,
            producedHash,
            now,
            PLATFORM_ADAPTER[s.platform],
          ),
        };
    // add() still dedupes on the external id, so a re-fetch of a known post stores nothing and is
    // counted in neither bucket.
    const emitCapture =
      options.prepareCapture && !dispatches.has(d.id)
        ? options.prepareCapture(d, p.text)
        : undefined;
    if (dispatches.add(d)) {
      emitCapture?.();
      if (duplicateOf) duplicates++;
      else stored++;
    }
  }
  return {
    source: s.name,
    fetched: res.posts.length,
    stored,
    duplicates,
    durationMs: Date.now() - started,
  };
}
