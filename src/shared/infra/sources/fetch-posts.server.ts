import { chatCompletionOnce, providerRpm, visionReaders } from "../ai-proxy.server";
import {
  LocalCandidateRepository,
  LocalDispatchRepository,
  LocalDroneRepository,
  LocalProcurementRepository,
  LocalSourceRepository,
  LocalTaxonomyCandidateRepository,
  LocalTaxonomyRepository,
} from "../storage/local-repository";
import {
  openAICompatibleAdjudicator,
  openAIContradictionAdjudicator,
} from "../openai-compatible-ai";
import { autoTriage, triageSummary } from "@/shared/infra/ingest/auto-triage";
import { secondAdjudicator } from "@/shared/infra/ingest/second-adjudicator.server";
import type { RecallRepo } from "@/shared/contracts/recall-repo";
import { evidencePhotos } from "@/entities/media/types";
import { outletWeights } from "@/entities/source/outlet-record";
import { weightInputs } from "@/entities/source/outlet-accuracy";
import { adjudicateContradictions } from "@/shared/infra/ingest/contradictions";
import { autoCorrect } from "@/shared/infra/ingest/auto-correct";
import {
  autonomySwitchEnabled,
  catalogRepairMode,
  CATALOG_REPAIR_MAX_ENTRIES,
  dispatchClaimLineageEnabled,
} from "@/shared/infra/autonomy/switches.server";
import { buildCatalogPattern, gateVerdict } from "@/shared/infra/ingest/ingest-relevance";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { mediaSummary, storePendingMedia } from "@/shared/infra/media/store-media.server";
import type { MediaPhase } from "@/entities/media/media-step";
import { pruneRepeatedCandidates } from "@/shared/infra/ingest/prune-candidates";
import {
  expireIrrelevantText,
  expireIrrelevantTextInStore,
} from "@/shared/infra/ingest/expire-irrelevant";
import { refreshLearnedHints } from "@/shared/infra/ingest/relevance-hints.server";
import { originFillReason, originProposal } from "@/entities/drone/origin-audit";
import { MAX_ORIGIN_FILLS_PER_RUN, repairCatalog } from "@/shared/infra/ingest/repair-catalog";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { originEvidence } from "@/shared/infra/identity/origin-evidence";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { requeueStaleWhenClear } from "@/shared/infra/evaluation/reread-hold.server";
import { rereadDegraded } from "@/shared/infra/ingest/degraded-reread.server";
import { serverServices } from "../server-services.server";
import { serverExtraction, serverModelConfig } from "../ingest/server-extraction.server";
import { serverBuildIdentity } from "../build-identity.server";
import {
  QUEUE_ROW,
  collectSource,
  fetchingProgress,
  processPending,
  REANALYSIS_BATCH,
  progressFromItem,
  type SyncReport,
  type WorkProgress,
} from "@/shared/infra/ingest/auto-ingest";
import { fetchOne, FETCH_CONCURRENCY, sourceHost } from "./fetch-posts";
import { fetchSourceHandle, fetchThirdParty } from "./safe-fetch.server";
import { mapWithConcurrency } from "./pool";

const serverCollectOptions = () => ({
  collectorEnvironment: "server" as const,
  collectorBuild: serverBuildIdentity(),
});
import {
  afterProbe,
  collectionStall,
  healthAfterRun,
  isCollectable,
  platformDrift,
  probeDue,
  type FetchOutcome,
} from "@/entities/source/health";
import { pruneSourceFetchLog, recordSourceFetch, type SourceFetchEntry } from "./fetch-log.server";
import { isDue, yieldBySource } from "@/entities/source/cadence";
import type { MonitoredSource } from "@/entities/source/types";
import type { DispatchRepository, SourceRepository } from "@/shared/contracts/repository";
import type { CollectOptions, Fetcher } from "@/shared/infra/ingest/collect";
import {
  recordAutonomyEvent,
  type AutonomyEventInput,
} from "@/shared/infra/autonomy/ledger.server";
import {
  recordCatalogDecisions,
  recordCatalogRepair,
  recordQueueDrain,
} from "@/shared/infra/autonomy/catalog-decisions.server";
import { recordInjectionSuspects } from "@/shared/infra/ingest/injection-ledger.server";
import { readHeldSet } from "@/shared/infra/evaluation/verifier-path-brake.server";

/** AI time per run. Under the 10-minute cron period so a run never overlaps the next tick. */
const AI_WINDOW_MS = 8 * 60_000;
const CALLS_PER_DISPATCH = 1.5;
/** How many dispatches one run may lease, also when pacing is off and only the deadline binds. */
const MAX_BATCH = 400;
/**
 * Deadline for one source's requests. `0` disables, matching the PROVIDER_TIMEOUT_MS convention in
 * the README; the default lives in fetch-posts.ts so the browser button shares it.
 */
const FETCH_TIMEOUT_MS = Number(process.env["FETCH_TIMEOUT_MS"] ?? 15_000);

/** Probes per sync. Two a run keeps the cost of the weekly check to a trickle beside the list. */
export const PROBES_PER_RUN = 2;

export interface ProbeDeps {
  sources: Pick<SourceRepository, "list" | "update">;
  dispatches: DispatchRepository;
  fetcher: Fetcher;
  record: (entry: SourceFetchEntry) => Promise<void>;
  recordEvent: (input: AutonomyEventInput) => Promise<unknown>;
}

/**
 * One probe fetch for up to PROBES_PER_RUN sources the system turned off (see probeDue). It runs
 * the same collection as the normal path, so posts it finds are stored like any others. A probe
 * that finds posts re-enables the source and writes one ledger event; a failed one only counts.
 * Returns how many were probed. Never throws: a probe must not change the sync's own result.
 */
export async function runSourceProbes(deps: ProbeDeps, now = Date.now()): Promise<number> {
  if (!autonomySwitchEnabled("source_probe")) return 0;
  let due: MonitoredSource[];
  try {
    due = deps.sources
      .list()
      .filter((s) => s.platform !== "X" && probeDue(s, now))
      .slice(0, PROBES_PER_RUN);
  } catch (e) {
    console.error("[sources:probe] could not list sources", e);
    return 0;
  }
  for (const s of due) {
    let ok = false;
    let fetched = 0;
    let duplicates = 0;
    let error: string | undefined;
    try {
      const c = await collectSource(s, deps.fetcher, deps.dispatches, serverCollectOptions());
      fetched = c.fetched;
      duplicates = c.duplicates;
      error = c.error;
      ok = !c.error && c.fetched > 0;
    } catch (e) {
      // A thrown probe is a failed probe: left uncounted, it would be retried on every tick.
      error = e instanceof Error ? e.message : String(e);
    }
    try {
      const at = new Date(now).toISOString();
      deps.sources.update(s.id, {
        lastFetched: at,
        lastError: error,
        ...afterProbe(s, ok, now),
        ...(ok ? { lastPostAt: at } : {}),
      });
      void deps.record({
        sourceId: s.id,
        ok,
        fetched,
        duplicates,
        error: error ?? (ok ? undefined : "probe found no posts"),
      });
      if (ok)
        await deps.recordEvent({
          action: "source_reenabled",
          actor: "sources:probe",
          actorKind: "system",
          targetCollection: "sources",
          targetId: s.id,
          before: { autoSync: false, disabledReason: s.disabledReason },
          after: { autoSync: true },
          reason: `weekly probe fetched ${fetched} post(s)`,
          reversible: true,
        });
    } catch (e) {
      console.error(`[sources:probe] could not record probe of ${s.id}`, e);
    }
  }
  return due.length;
}

/**
 * Server-side auto-ingest: the body the scheduled task invokes.
 *
 * Reuses the same write-through repositories the browser uses, attached to the backend's document store,
 * so candidates and merged specs persist exactly as on a manual sync. Only the transport
 * is server-side; collectSource, processPending and the two-tier pipeline are shared with the UI.
 */
export async function fetchAllSources(
  report?: (progress: WorkProgress) => Promise<void> | void,
  opts: {
    /** While set, stage 2 is skipped: the provider recently rate-limited this key. */
    cooldownUntil?: string;
    /** Poll every collectable source, not just those the cadence says are due. Manual runs force. */
    force?: boolean;
    /** Supplied only by the scheduled entry point, after winning the sync slot. */
    prepareCapture?: NonNullable<CollectOptions["prepareCapture"]>;
  } = {},
): Promise<{
  reports: SyncReport[];
  stopReason?: string;
  /** Why collection has stopped (collectionStall); the task run is then an alert, not ok. */
  stall?: string;
}> {
  const { backend } = serverServices();
  if (!backend.capabilities.sql) throw new Error("Auto-sync needs DATABASE_URL (PostgreSQL)");

  const store = await backend.documents();
  const sources = new LocalSourceRepository();
  const drones = new LocalDroneRepository();
  const candidates = new LocalCandidateRepository();
  const dispatches = new LocalDispatchRepository();
  const procurements = new LocalProcurementRepository();
  const taxonomies = new LocalTaxonomyRepository();
  const taxonomyCandidates = new LocalTaxonomyCandidateRepository();
  await Promise.all([
    sources.attach(store),
    drones.attach(store),
    candidates.attach(store),
    dispatches.attach(store),
    procurements.attach(store),
    taxonomies.attach(store),
    taxonomyCandidates.attach(store),
  ]);

  // The extractors, gates and thresholds live in one place, which the known-answer probes share.
  const model = await serverModelConfig();
  const { useRemote, cfg } = model;
  // The held verifier pass paths, read once for the run: a claim the sync adds on one is written
  // held. Undefined when the ledger cannot be read: nothing is marked then (verification-held.ts).
  const held = await readHeldSet();
  const deps = {
    drones,
    candidates,
    procurements,
    taxonomies,
    taxonomyCandidates,
    ...(held ? { held } : {}),
    ...(await serverExtraction(chatCompletionOnce, model)),
  };

  // Stage 1: collect every source into the dispatch queue (network only).
  // Opt-out rather than opt-in: sources without the flag predate it and keep being polled.
  // Off and paused sources are skipped; a pause ends on its own (see source-health.ts).
  // Within that, each source keeps a lane its own measured yield earned (cadence.ts), so the
  // fixed 10-minute cron stops spending most of its requests on sources that never paid off.
  // A manual run forces the whole list: an operator asking for "all" means all.
  const yields = yieldBySource(dispatches.list());
  const targets = sources
    .list()
    .filter(
      (s) =>
        s.platform !== "X" &&
        isCollectable(s) &&
        (opts.force === true || isDue(s, yields.get(s.id))),
    );
  const reports: SyncReport[] = [];

  // Article bodies need a DOM, so the extractor is server-only and injected into the shared
  // transport. Imported once per run, not once per source.
  // Also import content filters for post-processing
  const article =
    process.env["FETCH_ARTICLE_BODIES"] !== "0"
      ? (await import("../article.server")).extractArticle
      : undefined;

  // Content filters for reducing noise in extracted text
  const { filterGeneralContent, getFilterForPlatform } = await import("./content-filters");

  // Collected in parallel lanes rather than one source at a time: ~79 hosts fetched sequentially
  // paid the sum of every latency, which ran to minutes before stage 2 even began. Same-host
  // sources are still serialised (see the pool's `key`) and each request shares one deadline, so a
  // single dead endpoint can no longer hold the whole pass open.
  const fetcher = (s: (typeof targets)[number]) =>
    fetchOne(s, {
      timeoutMs: FETCH_TIMEOUT_MS,
      ...(process.env["X_BRIDGE_BASE"] ? { xBridgeBase: process.env["X_BRIDGE_BASE"] } : {}),
      ...(process.env["X_JINA_READER"] === "1" ? { xJinaReader: true } : {}),
      ...(article ? { article } : {}),
      fetchLink: fetchThirdParty,
      fetchHandle: fetchSourceHandle,
      execution: { environment: "server", build: serverBuildIdentity() },
    });

  // How many posts each fetched source returned, for the drift check below. A source that
  // errored is deliberately left out: an erroring host is the health streak's business, and
  // counting it as "no posts" would blame a parser for an outage.
  const fetchedById = new Map<string, number>();
  const outcomes: FetchOutcome[] = [];
  const collected = await mapWithConcurrency(
    targets,
    FETCH_CONCURRENCY,
    async (s) => {
      const c = await collectSource(s, fetcher, dispatches, {
        ...serverCollectOptions(),
        ...(opts.prepareCapture ? { prepareCapture: opts.prepareCapture } : {}),
      });
      if (!c.error) fetchedById.set(s.id, c.fetched);
      // The health streak is written after the pass (below): whether a failure counts against the
      // source depends on whether any other source answered.
      sources.update(s.id, { lastFetched: new Date().toISOString(), lastError: c.error });
      outcomes.push({ s, error: c.error, fetched: c.fetched });
      // Not awaited: the history row is bookkeeping, and recordSourceFetch never rejects, so the
      // worker's result and the sync's pace are the same with or without it. Relevance is not
      // known here (stage 2 counts it per batch, not per source), so the row carries 0 for it.
      void recordSourceFetch({
        sourceId: s.id,
        ok: !c.error,
        fetched: c.fetched,
        duplicates: c.duplicates,
        error: c.error,
      });
      return c;
    },
    {
      // One in-flight request per host: parallel requests to one host trip its rate limit.
      key: sourceHost,
      onSettled: (p) => {
        void report?.(fetchingProgress(p.item?.name ?? "", p.done, p.total));
      },
    },
  );

  // No source answered and several could not be reached: this host's network is down, which says
  // nothing about any source, so no streak moves and nothing is paused (see healthAfterRun).
  const health = healthAfterRun(outcomes);
  if (health.offline)
    console.warn(
      `[sources:sync] none of ${outcomes.length} source(s) could be reached — treated as an outage here, no source is counted as failing`,
    );
  for (const h of health.patches) sources.update(h.id, h.patch);
  // Read from the list as it now stands, so a run that polled nothing cannot report "ok".
  const stall = collectionStall(sources.list());
  if (stall) console.warn(`[sources:sync] ${stall}`);

  // Once per sync, after collection, so the age-based delete is one statement, not one per source.
  void pruneSourceFetchLog();

  // Every source on one platform answering 200 with no posts in the same run is what a parser
  // change looks like - one silent source reads as a quiet day, the fleet pattern does not.
  // Sources the cadence deferred are not in fetchedById, so they cannot masquerade as silence.
  const drift = platformDrift(
    sources
      .list()
      .filter((s) => fetchedById.has(s.id))
      .map((s) => ({
        platform: s.platform,
        fetched: fetchedById.get(s.id)!,
        lastPostAt: s.lastPostAt,
      })),
  );
  if (drift.length)
    console.log(
      `[sources:sync] suspicious: ${drift.join("; ")} — likely a parser change, not a quiet day`,
    );

  for (const result of collected) {
    // collectSource reports failures as a value, so a rejected worker is a bug (or a store
    // serialisation failure) rather than an unreachable source - either way it must be reported.
    const c = result.status === "fulfilled" ? result.value : null;
    reports.push({
      source: c?.source ?? "Unknown",
      fetched: c?.fetched ?? 0,
      relevant: 0,
      merged: 0,
      queued: 0,
      duplicates: c?.duplicates ?? 0,
      durationMs: c?.durationMs ?? 0,
      ...(c ? (c.error ? { error: c.error } : {}) : { error: "Collection failed" }),
    });
  }
  // Weekly probes of system-disabled sources, after the normal collection and kept out of its
  // reports. runSourceProbes never throws; the catch is for a bug in it, not an expected path.
  // Not while this host is offline: a probe that cannot leave here would spend one of the
  // source's MAX_PROBES and put the next a week away.
  try {
    if (!health.offline)
      await runSourceProbes({
        sources,
        dispatches,
        fetcher,
        record: recordSourceFetch,
        recordEvent: recordAutonomyEvent,
      });
  } catch (e) {
    console.error("[sources:probe] probe step failed", e);
  }
  if (opts.cooldownUntil) {
    const pending = dispatches.pending(Number.MAX_SAFE_INTEGER).length;
    const current = `Cooling down until ${opts.cooldownUntil} after a provider rate limit`;
    await report?.({ ...fetchingProgress(current, 0, 0), phase: "done", remaining: pending });
    reports.push({
      source: QUEUE_ROW,
      fetched: 0,
      relevant: 0,
      merged: 0,
      queued: 0,
      error: `${current}, ${pending} pending`,
    });
    return { reports, ...(stall ? { stall } : {}) };
  }

  // Stage 2: drain the queue for a fixed window; the rest waits for the next tick. Leased, so a
  // manual browser run overlapping this tick cannot process the same dispatch twice.
  //
  // The batch is sized from the request budget rather than a fixed count: the pacer allows
  // `rpm` calls a minute and a dispatch costs ~1.5 calls (tier-2 escalation), so this is about
  // what the window can actually fit. The deadline is the real bound - it keeps a slow model
  // from running the job into the next tick. With pacing off (self-hosted) the deadline alone
  // bounds the run. The lease scales with the batch (leaseFor) so it outlives the run.
  const rpm = providerRpm();
  const limit = rpm ? Math.ceil(((AI_WINDOW_MS / 60_000) * rpm) / CALLS_PER_DISPATCH) : MAX_BATCH;
  // Assigned only inside onItem, which control-flow analysis cannot see; the cast keeps it
  // from being narrowed to `null` for the rest of the function.
  let lastItem = null as WorkProgress | null;
  // The gate's learned terms, from the ledger; never throws, keeps the last good list.
  await refreshLearnedHints();
  // Pictures are stored around the analysis: a media-led post's before it (so a repost of a stored
  // photo is recognised), the other posts' after it. A failure here never fails the sync.
  const mediaLines: string[] = [];
  const mediaStep = async (phase: MediaPhase) => {
    try {
      const pattern = buildCatalogPattern(catalogueOf(drones));
      const r = await storePendingMedia(dispatches, {
        phase,
        relevant: (text) => gateVerdict(text, pattern).relevant,
        // A picture can rescue a post the text gate drops only when it will be read.
        readingEnabled: autonomySwitchEnabled("image_reading") && visionReaders().length > 0,
      });
      const line = mediaSummary(r);
      if (line) {
        console.log(`[sources:sync] ${line}`);
        mediaLines.push(line);
      }
    } catch (e) {
      console.error("[sources:sync] image step failed", e);
    }
  };
  await mediaStep("before_analysis");
  const p = await processPending(dispatches, deps, Math.min(limit, MAX_BATCH), {
    claimLineage: dispatchClaimLineageEnabled(),
    deadline: Date.now() + AI_WINDOW_MS,
    onItem: async (event) => {
      lastItem = progressFromItem(event);
      await report?.(lastItem);
    },
  });
  await mediaStep("after_analysis");
  // Irrelevant posts kept their text for the relevance check; past the window it goes back to a stub.
  // With SQL the store empties every row, including posts that left the cached window; the cache
  // holds a stale copy of those, which the bumped revision keeps from being written back.
  let expired = 0;
  try {
    expired = backend.capabilities.sql
      ? await expireIrrelevantTextInStore(serverServices().verification)
      : expireIrrelevantText(dispatches);
  } catch (e) {
    console.error("[sources:sync] could not empty expired irrelevant text", e);
  }
  if (expired) console.log(`[sources:sync] emptied the text of ${expired} irrelevant post(s)`);
  // Spare capacity goes to re-analysing posts an older pipeline handled. Only once the live
  // queue is empty and providers are answering, so fresh reporting always comes first; the
  // requeued posts are picked up by the next tick.
  // A new pipeline version is read by the known-answer probes first: the re-read waits for them
  // and is held while the same posts read worse than before (evaluation/reread-hold.ts). Asked
  // only when there is something to re-read.
  // Before those: posts read while a model they were owed did not answer (degraded-reread.server.ts).
  let rereadCount = 0;
  if (!p.stopReason && p.remaining === 0) {
    rereadCount = await rereadDegraded(dispatches, candidates, REANALYSIS_BATCH);
    if (rereadCount)
      console.log(
        `[sources:sync] queued ${rereadCount} post(s) read without a model to be read again`,
      );
    const reread = await requeueStaleWhenClear(dispatches, REANALYSIS_BATCH - rereadCount);
    if (reread.requeued)
      console.log(`[sources:sync] queued ${reread.requeued} older post(s) for re-analysis`);
    if (reread.held) console.log(`[sources:sync] re-read of older posts held: ${reread.held}`);
  }
  await recordCatalogDecisions(p.decisions ?? []);
  await recordInjectionSuspects(dispatches);
  // Work the Queue: corroborated names promoted, borderline matches adjudicated, stale
  // low-confidence candidates discarded. No model calls while the providers are out.
  const drain = autonomySwitchEnabled("queue_drain");
  const modelAvailable = useRemote && !p.stopReason;
  // The queue drain's extras. The reference list is what the last recall run found missing; a
  // storage failure there only means no reference corroboration this run.
  let reference: Awaited<ReturnType<RecallRepo["missing"]>> = [];
  if (drain) {
    try {
      reference = await serverServices().recall.missing();
    } catch (e) {
      console.error("[sources:sync] could not read the recall list for triage", e);
    }
  }
  const second = drain && modelAvailable ? secondAdjudicator(cfg) : undefined;
  const postById = new Map(dispatches.list().map((x) => [x.id, x]));
  const handedBack = new Set<string>();
  const triage = await autoTriage(
    { drones, candidates, taxonomies, ...(held ? { held } : {}) },
    {
      drain,
      reference,
      ...(second && "adjudicate" in second ? { adjudicateSecond: second.adjudicate } : {}),
      ...(second && "unavailable" in second ? { secondUnavailable: second.unavailable } : {}),
      posts: {
        state: (id) => {
          const x = postById.get(id);
          if (!x) return undefined;
          return {
            hasText: x.status === "processed" && !!x.text.trim(),
            handedBack: !!x.unreviewedHandBackAt || handedBack.has(id),
            queued: x.status === "pending" || x.reanalyze === true || handedBack.has(id),
            photos: evidencePhotos(x.media),
            publishedAt: x.publishedAt,
          };
        },
        // Only with a model to read it: a heuristic-only re-reading would leave it unreviewed again.
        ...(modelAvailable
          ? {
              handBack: (id: string, at: string) => {
                dispatches.update(id, {
                  status: "pending",
                  attempts: 0,
                  error: undefined,
                  reanalyze: true,
                  unreviewedHandBackAt: at,
                });
                handedBack.add(id);
              },
            }
          : {}),
      },
      // Outlet precision from the same archive the cadence reads, so a name is corroborated by
      // outlets whose past reporting backs them, not by two feeds that only ever repost. Relevance
      // sets the weight; how often the outlet's figures held up and whether it only re-posts
      // (the source's kind) scale it inside the same window (outlet-record.ts).
      outletWeights: outletWeights(
        dispatches.list(),
        weightInputs(drones.list(), sources.list(), dispatches.list()),
      ),
      ...(useRemote && !p.stopReason
        ? { adjudicate: openAICompatibleAdjudicator(cfg, chatCompletionOnce) }
        : {}),
    },
  );
  const triageLine = triageSummary(triage);
  if (triageLine) console.log(`[sources:sync] ${triageLine}`);
  await recordCatalogDecisions(triage.decisions ?? []);
  await recordQueueDrain(triage);
  // Stored records brought up to today's reading rules (narrowed semantics, deal figures out of
  // the specs, country spellings, deal links), so a rule fixed at ingest heals old data too.
  // It writes unless CATALOG_REPAIR says preview (log what it would change) or off, at most
  // CATALOG_REPAIR_MAX_ENTRIES entries a sync, so a new rule reaches the stored catalog in steps.
  {
    const mode = catalogRepairMode();
    if (mode !== "off") {
      // An origin is an identity decision: its sources are counted with the run's independence
      // context, as the other identity loops count theirs. It never throws; what it could not
      // load it counts without, which is never looser than attribution alone.
      // The context is read from 90 days of posts, so it is loaded only when an entry could get a
      // fill or an automatic change by its outlets alone (counting with it is never looser).
      const mayFill = drones.list().some((d) => {
        if (d.mergedInto) return false;
        const p = originProposal(d);
        return !!p && (p.kind === "fill" || !!p.auto);
      });
      const independence = mayFill ? await loadIndependence(store) : undefined;
      const repaired = repairCatalog(drones, procurements, {
        apply: mode === "on",
        terms: taxonomies.terms(),
        dispatches,
        candidates,
        maxEntries: CATALOG_REPAIR_MAX_ENTRIES,
        ...(independence
          ? { originEvidence: originEvidence(independence.ctx, dispatches.list()) }
          : {}),
        // Origin fills are a loop like the others: its cap grows with fills that survived, and a
        // category the breaker paused (cap 0) fills nothing until it restarts.
        ...(mode === "on"
          ? {
              maxOriginFills: (
                await readLoopCap(
                  "identity:origin",
                  ["origin_auto_applied"],
                  MAX_ORIGIN_FILLS_PER_RUN,
                  new Date(),
                )
              ).cap,
            }
          : {}),
      });
      // Each origin the repair filled and wrote is a decision taken alone: one ledger event, the
      // marker on the entry says what it rested on and what was there before.
      for (const fill of repaired.originFills)
        await recordAutonomyEvent({
          action: "origin_auto_applied",
          actor: "catalog-repair",
          actorKind: "system",
          targetCollection: "drones",
          targetId: fill.droneId,
          category: "origin_fill",
          before: { origin: fill.auto.previous },
          after: {
            origin: fill.auto.origin,
            reports: fill.auto.reports,
            sources: fill.auto.sources,
            // A country read from the maker says which maker and which systems it rested on.
            ...(fill.auto.basis ? { basis: fill.auto.basis } : {}),
            // A fill that returns after a withdrawal says so (reapply.ts).
            ...(fill.auto.flaps ? { reapplied: true, flaps: fill.auto.flaps } : {}),
          },
          reason: originFillReason(fill.name, fill.auto),
          reversible: true,
        });
      // What the repair wrote is on the record too: one event a run, with what it took out.
      if (mode === "on") await recordCatalogRepair(repaired);
      if (repaired.entries.length)
        console.log(
          `[sources:sync] catalog repair${mode === "on" ? "" : " (preview, nothing written)"}: ${repaired.drones} entr${repaired.drones === 1 ? "y" : "ies"}, ${repaired.procurementsAdded} procurement(s) filed, ${repaired.linksNarrowed} deal link set(s) narrowed${repaired.deferred ? `, ${repaired.deferred} more entr${repaired.deferred === 1 ? "y" : "ies"} left for the next sync` : ""}`,
        );
      // Candidates an earlier reading of the same post left behind.
      const pruned = pruneRepeatedCandidates(candidates, dispatches, { apply: mode === "on" });
      if (pruned.removed)
        console.log(
          `[sources:sync] ${mode === "on" ? "removed" : "would remove (preview)"} ${pruned.removed} repeated candidate(s)`,
        );
    }
  }
  // Unit slips and impossible figures, found without a model. First, so a slip it settles is no
  // longer a dispute to spend a contradiction check on. AUTOCORRECT=off keeps every finding a
  // proposal, the way RULES_AUTOPROMOTE=off keeps rules in shadow.
  const corrected = autoCorrect(drones, {
    apply: autonomySwitchEnabled("autocorrect"),
  });
  if (corrected.proposed || corrected.applied || corrected.withdrawn)
    console.log(
      `[sources:sync] auto-correct: ${corrected.proposed} proposed, ${corrected.applied} applied, ${corrected.withdrawn} withdrawn`,
    );
  // Every apply and withdrawal is a decision the system took alone: written down with the figure
  // as recorded and the figure consensus now reads, so it can be found and undone. Best effort.
  for (const change of corrected.changes)
    await recordAutonomyEvent({
      action: change.action === "applied" ? "correction_applied" : "correction_unapplied",
      actor: "auto-correct",
      actorKind: "verifier",
      targetCollection: "drones",
      targetId: `${change.droneId}/${change.specKey}/${change.claimKey}`,
      category: `${change.finding.kind}:${change.finding.basis}`,
      before: { value: change.recorded, source: change.source },
      after: {
        value: change.finding.value ?? null,
        unit: change.finding.unit ?? null,
        factor: change.finding.factor ?? null,
        applied: change.action === "applied",
      },
      reason:
        change.action === "applied"
          ? `${change.droneName}: ${change.finding.kind} correction (${change.finding.basis}) now read by consensus`
          : `${change.droneName}: correction no longer read by consensus (finding gone, changed, or its kind lost trust)`,
      reversible: true,
    });
  // Contested figures: the deep model says, once per disputed spec, which report behind the
  // disagreement is best supported. Provenance stays whole; the claims carry the verdict.
  const contradictions = await adjudicateContradictions(
    drones,
    useRemote && !p.stopReason
      ? { adjudicate: openAIContradictionAdjudicator(cfg, chatCompletionOnce) }
      : {},
  );
  if (contradictions.checked)
    console.log(
      `[sources:sync] contradictions: ${contradictions.checked} spec(s) checked, ${contradictions.outliers} claim(s) marked outlier, ${contradictions.unresolved} left open for want of a ground${contradictions.stopReason ? ` (stopped: ${contradictions.stopReason})` : ""}`,
    );
  await report?.({
    phase: "done",
    current: lastItem?.current ?? QUEUE_ROW,
    ...(lastItem?.currentId ? { currentId: lastItem.currentId } : {}),
    index: lastItem?.index ?? 0,
    total: lastItem?.total ?? 0,
    processed: p.processed,
    irrelevant: p.irrelevant,
    merged: p.merged,
    promoted: p.promoted,
    discarded: p.discarded,
    queued: p.queued,
    failed: p.failed,
    remaining: p.remaining,
    updatedAt: new Date().toISOString(),
  });
  reports.push({
    source: QUEUE_ROW,
    fetched: p.processed + p.irrelevant,
    relevant: p.processed,
    merged: p.merged,
    queued: p.queued,
    ...(triageLine ? { triage: triageLine } : {}),
    ...(mediaLines.length ? { media: mediaLines.join("; ") } : {}),
    ...(rereadCount
      ? { reread: `${rereadCount} post(s) read without a model queued to be read again` }
      : {}),
    // Backlog is reported whenever there is any, not only on failure - otherwise a queue that
    // is quietly growing looks identical to a healthy one.
    ...(p.failed || p.remaining
      ? {
          error: `${p.failed} failed${p.stopReason ? ` · ${p.stopReason}` : ""}, ${p.remaining} pending`,
        }
      : {}),
  });
  // Writes are queued per document behind the read-modify-write; the request (and the cron tick
  // that owns it) must not return while they are still in flight.
  await Promise.all([
    sources.flush(),
    drones.flush(),
    candidates.flush(),
    dispatches.flush(),
    procurements.flush(),
    taxonomies.flush(),
    taxonomyCandidates.flush(),
  ]);
  return {
    reports,
    ...(p.stopReason ? { stopReason: p.stopReason } : {}),
    ...(stall ? { stall } : {}),
  };
}
