import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { MAX_ATTEMPTS, type RawDispatch } from "@/entities/dispatch/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import { runTwoTier, type PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { ProviderOutageError } from "@/shared/contracts/ai";
import { traceFailure, traceItem } from "@/shared/infra/pipeline-trace";
import {
  GATE_VERSION,
  buildCatalogPattern,
  gateVerdict,
} from "@/shared/infra/ingest/ingest-relevance";
import { stampEvents } from "@/shared/infra/ingest/event-stamp";
import {
  stageReanalysis,
  stageReanalysisCandidates,
  supersedeCandidates,
} from "@/shared/infra/ingest/retraction";
import { describeIrrelevant, describeItem } from "@/shared/infra/ingest/trace-lines";
import { postExcerpt, type WorkItemEvent } from "@/shared/infra/ingest/ingest-progress";
import { leaseFor } from "@/shared/infra/ingest/ingest-lease";
import type { ProcessReport } from "@/shared/infra/ingest/ingest-reports";
import {
  formatProviderError,
  PROVIDER_OUTAGE_KINDS,
  providerErrorKind,
} from "@/shared/infra/ingest/provider-outage";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { attributedOrigins } from "@/entities/dispatch/attribution";
import { imageTextOf, postText } from "@/entities/dispatch/post-text";
import { BANDS_READER, statedFrequencies } from "@/entities/normalization/frequency-text";
import { evidencePhotos, MAX_MEDIA_PER_POST } from "@/entities/media/types";
import { injectionStamp, isSuspectPost } from "@/entities/dispatch/injection-scan";
import { catalogueOf, storedEntry } from "@/shared/infra/catalog-view";
import { beginProcessingLineage, finishProcessingLineage } from "./processing-lineage";

/** The entries a post's candidates were filed on. */
const entriesOf = (d: RawDispatch, deps: Pick<PipelineDeps, "candidates">): Set<string> =>
  new Set(
    deps.candidates
      .list()
      .flatMap((c) => (c.dispatchId === d.id && c.resolvedInto ? [c.resolvedInto] : [])),
  );

/** Whether a report other than this post, filed on the entry, states the single frequency. */
const statedByOthers =
  (d: RawDispatch, deps: Pick<PipelineDeps, "candidates">) => (droneId: string, mhz: number) =>
    deps.candidates.list().some(
      (c) =>
        c.resolvedInto === droneId &&
        c.dispatchId !== d.id &&
        // What the model read in the post's images is kept apart from its words.
        statedFrequencies([c.raw, c.imageText].filter(Boolean).join("\n")).some(
          ({ range }) => range[0] === mhz && range[1] === mhz,
        ),
    );

/** The outlets a post attributes its content to, for each claim's lineage (independence reads it). */
const originsField = (d: RawDispatch): { origins?: string[] } => {
  const origins = attributedOrigins(d.text, d.sourceName);
  return origins.length ? { origins } : {};
};

/** The post's evidence photos, for each claim's lineage (independence reads them). */
const photosField = (d: RawDispatch): { photos?: string[] } => {
  const photos = evidencePhotos(d.media).slice(0, MAX_MEDIA_PER_POST);
  return photos.length ? { photos } : {};
};

/**
 * Stage 2 — AI work on stored dispatches, bounded per run. Non-drone posts are reduced to a
 * stub (kept only for dedupe); drone posts keep full text and get provenance links.
 * Each item is marked in the same step that processes it, so a re-run never redoes work.
 */
export async function processPending(
  dispatches: DispatchRepository,
  deps: PipelineDeps,
  limit = 20,
  opts: {
    /** Supplied by the opt-in PostgreSQL-backed server ingest path. */
    claimLineage?: boolean;
    leaseMs?: number;
    owner?: string;
    /** Epoch ms after which no new post is started; the rest stay pending for the next run. */
    deadline?: number;
    /** Called before each post is marked. A failure here is ignored so progress cannot fail the batch. */
    onItem?: (event: WorkItemEvent) => void | Promise<void>;
  } = {},
): Promise<ProcessReport> {
  const rep: ProcessReport = {
    processed: 0,
    irrelevant: 0,
    merged: 0,
    promoted: 0,
    discarded: 0,
    queued: 0,
    failed: 0,
    remaining: 0,
    leased: 0,
    heuristicOnly: 0,
    tier1Calls: 0,
    tier2Calls: 0,
    parseFailures: 0,
    decisions: [],
  };

  // Lease first, then process. Reading `pending()` directly is a read-then-write race: the
  // browser's "Analyse queue" and the cron task both call this, and both would see the same
  // documents and produce duplicate candidates and duplicate merges. Claiming in storage
  // makes the set exclusive. A null result means the store cannot lease, so fall back.
  const leaseMs = opts.leaseMs ?? leaseFor(limit);
  const owner = opts.owner ?? crypto.randomUUID();
  let claimed: string[] | null = null;
  if (dispatches.claim) claimed = await dispatches.claim(limit, leaseMs, owner);
  // Leases are released in `finally` so a thrown pipeline error cannot leave documents pinned
  // until the lease expires. A crashed worker is covered by the expiry instead.
  try {
    const batch =
      claimed === null
        ? dispatches.pending(limit)
        : claimed
            .map((id) => dispatches.list().find((d) => d.id === id))
            .filter((d): d is NonNullable<typeof d> => !!d);
    rep.leased = claimed?.length ?? 0;

    // Build the dynamic catalog pattern once per batch — regex construction is
    // relatively expensive, so we don't want to do it per-post.
    const catalogPattern = buildCatalogPattern(catalogueOf(deps.drones));

    for (let i = 0; i < batch.length; i++) {
      const d = batch[i]!;
      if (opts.deadline !== undefined && Date.now() >= opts.deadline) break;
      try {
        await opts.onItem?.({
          id: d.id,
          sourceName: d.sourceName,
          excerpt: postExcerpt(d.text),
          index: i + 1,
          total: batch.length,
          processed: rep.processed,
          irrelevant: rep.irrelevant,
          merged: rep.merged,
          promoted: rep.promoted,
          discarded: rep.discarded,
          queued: rep.queued,
          failed: rep.failed,
          remaining: dispatches.pending(Number.MAX_SAFE_INTEGER).length,
        });
      } catch {
        /* progress must not fail the batch */
      }
      const now = new Date().toISOString();
      // The one point every post passes (gap-collected and recovered ones included): flagged here,
      // analysed all the same. A post an analyst cleared is never flagged again.
      // The scan reads what the extractor reads: the post and the text a model read in its images.
      const stamp = injectionStamp({ ...d, text: postText(d) }, now);
      if (stamp) dispatches.update(d.id, { injectionSuspect: stamp });
      const suspect = stamp !== undefined || isSuspectPost(d);
      const processingAttempt = beginProcessingLineage(d, opts.claimLineage);
      const reanalysis = d.reanalyze
        ? stageReanalysis(d, deps.drones, entriesOf(d, deps), statedByOthers(d, deps))
        : undefined;
      // A post the relevance recovery sent back (a reader named a system in it) is analysed
      // whatever the gate says: the gate is what it is correcting, and the pipeline's own verdict
      // on it stands.
      // So is a post read again that gave a system: turning it away would take back what it gave
      // without a new reading.
      const judged =
        d.relevanceCheck?.recovered || (d.reanalyze && d.droneIds?.length)
          ? undefined
          : gateVerdict(postText(d), catalogPattern);
      const gate = judged ?? { relevant: true, admittedBy: undefined };
      // Only where the gate was asked: a post let past it keeps the version that judged it.
      const gateStamp = judged ? { gateVersion: GATE_VERSION } : {};
      const isRelevant = gate.relevant;
      try {
        if (!isRelevant) {
          await reanalysis?.commit();
          dispatches.update(d.id, {
            status: "irrelevant",
            ...gateStamp,
            ...finishProcessingLineage(d, processingAttempt, "irrelevant"),
            // The text stays for IRRELEVANT_TEXT_DAYS so the gate can be checked against itself;
            // expireIrrelevantText (run with the sync) then empties it to the dedupe stub.
            processedAt: now,
            pipelineVersion: PIPELINE_VERSION,
            reanalyze: false,
            failedUnder: undefined,
            failedAt: undefined,
            degradedRead: undefined,
          });
          rep.irrelevant++;
          traceItem(
            describeIrrelevant(
              d,
              i + 1,
              batch.length,
              dispatches.pending(Number.MAX_SAFE_INTEGER).length,
            ),
          );
          continue;
        }
        const outputs = reanalysis && stageReanalysisCandidates(deps.candidates);
        const images = imageTextOf(d);
        const r = await runTwoTier(
          postText(d),
          `${d.sourceName} · ${d.url}`,
          reanalysis && outputs
            ? { ...deps, drones: reanalysis.drones, candidates: outputs.candidates }
            : deps,
          {
            dispatchId: d.id,
            ...(processingAttempt ? { processingAttempt } : {}),
            url: d.url,
            ...(d.publishedAt ? { publishedAt: d.publishedAt } : {}),
            ...(d.contentHash ? { contentHash: d.contentHash } : {}),
            // The candidate and the verifier keep the post's own words apart from the image text.
            ...(images ? { ownText: d.text, imageText: images } : {}),
            ...originsField(d),
            ...photosField(d),
            ...(suspect ? { injectionSuspect: true } : {}),
            ...(d.contentHash !== undefined && d.provenance?.hash !== undefined
              ? {
                  hashProvenance: {
                    copiedFrom: "dispatch.contentHash" as const,
                    algorithmId: d.provenance.hash.algorithmId,
                    implementationVersion: d.provenance.hash.implementationVersion,
                    evidence: d.provenance.hash.evidence,
                  },
                }
              : {}),
          },
        );
        await reanalysis?.commit(outputs?.outputs());
        outputs?.commit();
        if (d.reanalyze)
          supersedeCandidates(
            d,
            [r.candidate.id, ...(r.relatedCandidates ?? []).map((c) => c.id)],
            deps,
          );
        dispatches.update(d.id, {
          status: "processed",
          ...gateStamp,
          ...(gate.admittedBy ? { admittedByHint: gate.admittedBy } : {}),
          ...finishProcessingLineage(d, processingAttempt, "processed", [
            r.candidate,
            ...(r.relatedCandidates ?? []),
          ]),
          processedAt: now,
          pipelineVersion: PIPELINE_VERSION,
          bandsReader: BANDS_READER,
          reanalyze: false,
          outcome: r.kind,
          candidateIds: [r.candidate.id, ...(r.relatedCandidates ?? []).map((c) => c.id)],
          droneIds: r.droneIds?.length
            ? r.droneIds
            : r.kind === "auto-merged" || r.kind === "auto-promoted"
              ? [r.droneId]
              : r.candidate.extraction.matchId
                ? [r.candidate.extraction.matchId]
                : [],
          error: undefined,
          failedUnder: undefined,
          failedAt: undefined,
          // A reading a model was owed and did not give is marked, so the sync reads the post
          // again (requeueDegraded); a whole reading takes the mark off.
          degradedRead: r.trace?.degraded.length
            ? { at: now, notes: r.trace.degraded, rereads: d.degradedRead?.rereads ?? 0 }
            : undefined,
          analysisFingerprint: [
            d.contentHash ?? d.id,
            r.candidate.extraction.metadata?.schemaVersion ?? 1,
            r.candidate.extraction.metadata?.promptVersion ?? "legacy",
            r.candidate.extraction.metadata?.model ?? "local",
          ].join(":"),
          ...(r.candidate.extraction.metadata
            ? {
                analysis: {
                  ...r.candidate.extraction.metadata,
                  ...(r.trace?.droppedForEvidence
                    ? { droppedForEvidence: r.trace.droppedForEvidence }
                    : {}),
                  ...(r.trace?.requoted ? { requoted: r.trace.requoted } : {}),
                  ...(r.trace?.droppedObservations
                    ? { droppedObservations: r.trace.droppedObservations }
                    : {}),
                },
              }
            : {}),
        });
        rep.processed++;
        if (r.candidate.extraction.metadata?.engine === "heuristic") rep.heuristicOnly!++;
        else rep.tier1Calls!++;
        if (r.candidate.tier === 2) rep.tier2Calls!++;
        traceItem(
          describeItem(
            d,
            r,
            i + 1,
            batch.length,
            rep,
            deps,
            dispatches.pending(Number.MAX_SAFE_INTEGER).length,
          ),
        );
        if (r.kind === "auto-merged" || r.kind === "auto-promoted") {
          rep.decisions!.push({
            kind: r.kind === "auto-merged" ? "merged" : "promoted",
            by: "pipeline",
            droneId: r.droneId,
            droneName: storedEntry(deps.drones, r.droneId)?.name ?? r.droneId,
            candidateId: r.candidate.id,
            dispatchId: d.id,
            ...(r.droneIds?.length ? { droneIds: r.droneIds } : {}),
            confidence: r.candidate.extraction.confidence,
            source: r.candidate.source,
          });
        }
        if (r.kind === "auto-merged") rep.merged++;
        else if (r.kind === "auto-promoted") rep.promoted++;
        else if (r.kind === "auto-discarded") rep.discarded++;
        else rep.queued++;
      } catch (e) {
        const error = e instanceof Error ? e.message : "Processing failed";
        // A failure is the case where the log matters most, so it is traced even at level 0 and
        // names the post, so the line is actionable on its own.
        traceFailure([
          `${i + 1}/${batch.length}`,
          d.sourceName,
          "engine=failed",
          `FAILED: ${error}`,
        ]);
        if (e instanceof ProviderOutageError) {
          // Every provider is refusing or cooling down: the post is not at fault, so it keeps its
          // attempt budget and stays pending, and the batch stops. The reason is phrased so the
          // cooldown in source-sync recognises it as an outage even when the last provider's
          // error alone (say, a timeout) would not read as one.
          if (e.oversized && e.budgetRetryAt) {
            // A pending debit may settle before reset. Leave smaller posts eligible now.
            const budgetRetryMs = Math.min(Date.parse(e.budgetRetryAt), Date.now() + 300000);
            dispatches.update(d.id, {
              error,
              budgetRetryMs,
              ...finishProcessingLineage(d, processingAttempt, "failed"),
            });
            continue;
          }
          const formatted = formatProviderError(error);
          const kind = providerErrorKind(formatted);
          dispatches.update(d.id, {
            error,
            ...finishProcessingLineage(d, processingAttempt, "failed"),
          });
          rep.failed++;
          // Extraction alone has to wait, so the text names no provider failure: source-sync would
          // cool the whole sync down for it, triage and contradiction checks included.
          if (e.loopSpent) {
            rep.extractionSpent = true;
            rep.stopReason = `Extraction waits: ${SHARE_SPENT}`;
            break;
          }
          rep.stopReason = e.budgetRetryAt
            ? `AI budget deferred until ${e.budgetRetryAt}`
            : kind && PROVIDER_OUTAGE_KINDS.has(kind)
              ? formatted
              : "Provider unavailable";
          break;
        }
        const attempts = (d.attempts ?? 0) + 1;
        if (/invalid extraction json|json/i.test(error)) rep.parseFailures!++;
        dispatches.update(d.id, {
          attempts,
          error,
          ...finishProcessingLineage(d, processingAttempt, "failed"),
          status: attempts >= MAX_ATTEMPTS ? "failed" : "pending",
          // A failure for good remembers the version it failed under, so the stale sweep does
          // not hand it back every sync until the pipeline changes.
          ...(attempts >= MAX_ATTEMPTS ? { failedUnder: PIPELINE_VERSION, failedAt: now } : {}),
        });
        rep.failed++;
        // Stop the batch only on provider-level outages (rate limit, credits, auth, provider
        // down): those will fail every remaining document too, so retrying after a cooldown is
        // cheaper than burning the window one rejection at a time. A document-specific failure
        // only skips that one post — one bad document must not starve the rest of the queue.
        // stopReason is set only when the batch actually stops; it is what the cooldown logic
        // in source-sync keys off, so a skipped document must not read as a stopped run.
        const kind = providerErrorKind(error);
        if (kind && PROVIDER_OUTAGE_KINDS.has(kind)) {
          rep.stopReason = formatProviderError(error);
          break;
        }
      }
    }
    // The batch is analysed: correlate what the archive now holds into events, so the feed can
    // show one story carried by many outlets. Additive - no analysis reads it yet.
    stampEvents(dispatches);
  } finally {
    // Release everything this run took, including the ones it never reached after `break`,
    // so a rate-limited pass does not stall the queue for the rest of the lease window.
    if (claimed?.length) await dispatches.release?.(claimed, owner).catch(() => {});
  }
  rep.remaining = dispatches.pending(Number.MAX_SAFE_INTEGER).length;
  return rep;
}
