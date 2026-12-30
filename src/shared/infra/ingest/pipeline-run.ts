import type { Candidate, Drone, Extraction } from "@/entities/drone/types";
import { ProviderOutageError, type IntelExtractor } from "@/shared/contracts/ai";
import type { PipelineDeps } from "./pipeline-types";
import {
  enrichProcurement,
  procurementsFrom,
  splitFinancialSpecs,
} from "@/entities/procurement/routing";
import { mergeLinks, normalizeExtraction, toRFLink } from "@/entities/normalization/apply";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import { linkQuotes, readingsOfSystem, statedParent } from "@/entities/drone/link-citations";
import { catalogueOf, storedEntry } from "@/shared/infra/catalog-view";
import { combineExtractions, needsDeepAI, needsFastAI } from "@/entities/drone/extraction-gates";
import { outletKey } from "@/entities/source/outlet-record";
import { mergeDroneIntelligence } from "@/entities/drone/merge-intelligence";
import { verifyNewClaims } from "@/entities/drone/verification";
import type { AnalysisContext, PipelineTrace, PipelineResult } from "./pipeline-types";
import {
  annotate,
  applyNormalization,
  collisionKey,
  findExistingSystemByIdentity,
  fileCounterparts,
  fileVariant,
  lineageOf,
  withEntryMeant,
  withNormalizedRf,
  readBy,
} from "./pipeline-internal";
import {
  collidesWithCatalog,
  counterpartsIn,
  notASystemName,
  otherMediumThan,
  suppressedNameKeys,
  takenBackFrom,
} from "./pipeline-triage";
import { applyRelatedSystems, extractionForSystem } from "./pipeline-slice";
import { claimIdsOf, promote, recordOrigin } from "./pipeline-actions";
import {
  applyEvidenceBrake,
  brakeEvents,
  brakeLinkQuotes,
  brakeObservations,
} from "./evidence-brake";
import { claimProcessingRef, describeCandidateOutput } from "./processing-lineage";

export async function runTwoTier(
  raw: string,
  source: string,
  d: PipelineDeps,
  context: AnalysisContext = {},
): Promise<PipelineResult> {
  // `raw` is what the extractors and the evidence brake read (the joined post text when the post
  // has image text). The candidate and the verifier keep the post's own words apart from it.
  const own = context.ownText ?? raw;
  // Extractors match against the catalogue as readers see it: a merge group is one entry.
  const catalog = catalogueOf(d.drones);
  let tier: 1 | 2 = 1;
  let extraction: Extraction | undefined;
  /** Why a tier fell back, re-applied to every per-system candidate (see extractionForSystem). */
  const degraded: string[] = [];
  /** Which engines actually answered, for the per-item trace. */
  const engines: string[] = [];
  // Against the post's own words: a citation has no way to say that its quote was read in an image.
  const read = async (reader: IntelExtractor, context?: Extraction) =>
    brakeLinkQuotes(own, await reader.extract(raw, catalog, context));
  const heuristic = d.heuristicFirst !== false ? (d.heuristic ?? d.fallback) : undefined;
  if (heuristic) {
    extraction = await heuristic.extract(raw, catalog);
    engines.push("heuristic");
  }
  /**
   * What tier 2 is shown as "deterministic observations": the heuristic's reading only. Shown
   * tier 1's answer as well, it anchored on tier 1's mistakes, and a figure both tiers read was
   * one reading confirmed by itself rather than two.
   */
  const observations = extraction;

  const fastGate = extraction
    ? needsFastAI(extraction, d.escalationThreshold)
    : { needed: true, reasons: ["heuristic-disabled"] };
  const tier1IsHeuristic = heuristic && d.tier1.label === heuristic.label;
  if (fastGate.needed && !tier1IsHeuristic) {
    try {
      const refined = await read(d.tier1, extraction);
      extraction = extraction ? combineExtractions(extraction, refined) : refined;
      if (extraction.metadata) extraction.metadata.escalationReasons = fastGate.reasons;
      engines.push("t1");
    } catch (err) {
      if (d.deferOnOutage && err instanceof ProviderOutageError) throw err;
      if (!extraction) {
        if (!d.fallback) throw err;
        degraded.push("tier-1 AI unavailable — heuristic");
        extraction = annotate(await d.fallback.extract(raw, catalog), degraded.at(-1)!);
      } else {
        degraded.push("tier-1 AI unavailable — kept heuristic");
        extraction = annotate(extraction, degraded.at(-1)!);
      }
      // The post stays in its extraction-hint arm, as a read that failed (extraction-hints.ts).
      const stamp = d.hintStamp?.(raw);
      if (stamp && extraction.metadata)
        extraction = {
          ...extraction,
          metadata: { ...extraction.metadata, hints: { ...stamp, failed: true } },
        };
      console.error(
        "[pipeline] tier-1 call failed, using deterministic result",
        (err as Error).message,
        "source:",
        source,
      );
    }
  }
  if (!extraction) {
    extraction = await read(d.tier1);
    engines.push("t1");
  }
  if (!extraction) throw new Error("Extraction engine returned no result");

  const deepGate = d.forceDeepAnalysis
    ? { needed: true, reasons: ["analyst-requested-deep-analysis"] }
    : needsDeepAI(extraction, d.escalationThreshold);
  const tier2IsSameHeuristic = heuristic && d.tier2.label === heuristic.label;
  if (deepGate.needed && !tier2IsSameHeuristic) {
    tier = 2;
    try {
      extraction = combineExtractions(extraction, await read(d.tier2, observations));
      engines.push("t2");
      if (extraction.metadata) {
        extraction.metadata.escalationReasons = [
          ...(extraction.metadata.escalationReasons ?? []),
          ...deepGate.reasons,
        ];
      }
    } catch (err) {
      // The deep pass was owed (low confidence or conflicting identity); keeping the shallow
      // result during an outage would skip it for good.
      if (d.deferOnOutage && err instanceof ProviderOutageError) throw err;
      tier = 1;
      console.error("[pipeline] tier-2 call failed, keeping tier-1 result", (err as Error).message);
      degraded.push("tier-2 AI unavailable — kept tier 1");
      extraction = annotate(extraction, degraded.at(-1)!);
    }
  }
  // Autonomy brake (evidence-brake.ts): a model-produced figure, event or observation is only
  // actionable if its quote appears in the original post; one AI repair attempt may re-quote a
  // figure. Run on the whole extraction before it is split by system and before deal figures are
  // routed to procurement, so every system's slice is held to it, not only the primary's, and a
  // deal figure is quoted before it becomes a record. Counted, so a drop is visible.
  brakeEvents(raw, extraction);
  const droppedObservations = brakeObservations(raw, extraction);
  const brake = await applyEvidenceBrake(
    raw,
    extraction,
    extraction.metadata?.engine,
    tier === 2 ? d.tier2 : d.tier1,
  );
  extraction = withEntryMeant(extraction, own, catalog);
  const fullExtraction: Extraction = extraction;
  // Built once and attached to whichever outcome is returned. `specsMerged` is filled in on the
  // merge path below, where the pre- and post-merge catalog entry are both in hand.
  const trace: PipelineTrace = {
    heuristic: engines.includes("heuristic"),
    engines,
    degraded: [...degraded],
    reasons: [
      ...(fastGate.needed && !tier1IsHeuristic ? fastGate.reasons : []),
      ...(deepGate.needed && !tier2IsSameHeuristic ? deepGate.reasons : []),
    ],
    specs: fullExtraction.specs.length,
    // `systems`, not `systemExtractions`: the latter only exists for a multi-system split, so
    // counting it reports 0 for every ordinary post.
    systems: fullExtraction.systems?.length ?? (fullExtraction.name ? 1 : 0),
  };
  if ((fullExtraction.systemExtractions?.length ?? 0) > 1) {
    const primary =
      fullExtraction.systemExtractions?.find((s) => s.matchId === fullExtraction.matchId) ??
      fullExtraction.systemExtractions?.find((s) => s.name === fullExtraction.name) ??
      fullExtraction.systemExtractions?.[0];
    if (primary) extraction = extractionForSystem(fullExtraction, primary, degraded);
  } else if (fullExtraction.systemExtractions?.[0]?.events?.length) {
    // One system: its events are the extraction's, the way its specs already are.
    extraction = { ...extraction, events: fullExtraction.systemExtractions[0].events };
  }
  if ((fullExtraction.systemExtractions?.length ?? 0) <= 1) {
    // The passage may stand beside the system's name in another place of the reply than the maker.
    extraction = {
      ...extraction,
      ...linkQuotes(extraction, [extraction, ...readingsOfSystem(fullExtraction, extraction)]),
      ...(extraction.systems
        ? {
            systems: extraction.systems.map((s) => ({
              ...s,
              ...linkQuotes(s, [s, ...readingsOfSystem(fullExtraction, s)]),
            })),
          }
        : {}),
    };
  }
  const normalized = applyNormalization(extraction, d.taxonomies?.terms());
  extraction = normalized.extraction;
  // Deal figures leave the drone specs here and become procurement records.
  {
    const routed = splitFinancialSpecs(extraction);
    extraction = routed.extraction;
    if (d.procurements && routed.financial.length) {
      // The post may name several systems while `extraction` is the primary slice. Keep every
      // name/id available for linking, while the amount/company still come from the routed claims.
      const procurementExtraction: Extraction = {
        ...extraction,
        ...(fullExtraction.systems ? { systems: fullExtraction.systems } : {}),
        ...(fullExtraction.systemExtractions
          ? { systemExtractions: fullExtraction.systemExtractions }
          : {}),
      };
      let records = procurementsFrom(routed.financial, procurementExtraction, source, context.url, {
        ...(context.dispatchId ? { sourceId: context.dispatchId } : {}),
        ...(context.publishedAt ? { publishedAt: context.publishedAt } : {}),
        post: own,
        catalog,
      });
      if (d.procurementExtractor && records.length) {
        try {
          const extracted = await d.procurementExtractor(
            raw,
            source,
            routed.financial.map((s) => s.evidence ?? ""),
          );
          if (extracted) records = records.map((p) => enrichProcurement(p, extracted));
        } catch (err) {
          // A procurement record with the source figure is still useful when the metadata call
          // fails; the deterministic fields are already complete.
          console.error(
            "[pipeline] procurement extraction failed, keeping routed record",
            (err as Error).message,
            "source:",
            source,
          );
        }
      }
      for (const p of records) d.procurements.add(p);
    }
  }
  if (brake.dropped) trace.droppedForEvidence = brake.dropped;
  if (brake.requoted) trace.requoted = brake.requoted;
  if (droppedObservations) trace.droppedObservations = droppedObservations;
  for (const unknown of normalized.unknowns) {
    d.taxonomyCandidates?.record(unknown.rawTerm, unknown.taxonomy, { source });
  }
  // An auto-merge must never crash the dispatch. The extractor matched against a catalog
  // snapshot; the target can since have been merged away by a concurrent analyst run (or the
  // id was hallucinated). Clear the stale match and let the promote/queue/discard gates decide
  // below — throwing here would burn the dispatch's retry budget for a transient state.
  if (extraction.matchId && !storedEntry(d.drones, extraction.matchId)) {
    const { matchId: stale, ...rest } = extraction;
    void stale;
    extraction = rest;
  } else if (extraction.matchId) {
    // A match on an entry merged away since the snapshot is filed under the entry it answers to.
    // So are its other mentions in the reading, which are found by the same id.
    const from = extraction.matchId;
    const matchId = storedEntry(d.drones, from)!.id;
    const moved = <T extends { matchId?: string }>(s: T): T =>
      s.matchId === from ? { ...s, matchId } : s;
    extraction = {
      ...extraction,
      matchId,
      ...(extraction.systems ? { systems: extraction.systems.map(moved) } : {}),
      ...(extraction.systemExtractions
        ? { systemExtractions: extraction.systemExtractions.map(moved) }
        : {}),
    };
  }
  // Somebody took this post back out of that entry: it goes to the queue, still refused there.
  let refusedEntryId: string | undefined;
  if (extraction.matchId && takenBackFrom(d, context.dispatchId, extraction.matchId)) {
    const { matchId, ...rest } = extraction;
    refusedEntryId = matchId;
    extraction = rest;
  }
  // Perhaps a namesake of the entry it is matched to: it waits for the model's word.
  const doubt = otherMediumThan(d, extraction.matchId, own);
  if (doubt) extraction = annotate(extraction, doubt);
  const candidate: Candidate = {
    id: crypto.randomUUID(),
    raw: own,
    ...(context.imageText ? { imageText: context.imageText } : {}),
    source,
    ...(context.dispatchId ? { dispatchId: context.dispatchId } : {}),
    ...(context.publishedAt ? { publishedAt: context.publishedAt } : {}),
    ...(context.contentHash ? { contentHash: context.contentHash } : {}),
    ...(context.origins?.length ? { origins: context.origins } : {}),
    ...(context.photos?.length ? { photos: context.photos } : {}),
    ...(context.injectionSuspect ? { injectionSuspect: true } : {}),
    ...(context.contentHash !== undefined && context.hashProvenance !== undefined
      ? { hashProvenance: context.hashProvenance }
      : {}),
    createdAt: new Date().toISOString(),
    ...(refusedEntryId ? { refusedEntryId, refusedBy: "analyst" } : {}),
    tier,
    extraction,
    quality: {
      confidence: extraction.confidence,
      specCount: extraction.specs.length,
      evidenceSpecCount: extraction.specs.filter((spec) => Boolean(spec.evidence)).length,
      systemNames: extraction.systems?.length
        ? extraction.systems.map((s) => s.name).filter((name): name is string => Boolean(name))
        : extraction.name
          ? [extraction.name]
          : [],
      risks: [
        ...new Set([
          ...(extraction.metadata?.escalationReasons ?? []),
          ...(extraction.systems?.length && extraction.systems.length > 1
            ? ["multi-system-attribution"]
            : []),
          ...(collidesWithCatalog(extraction, catalogueOf(d.drones))
            ? ["name collides with an existing catalog system"]
            : []),
          ...(extraction.name && notASystemName(extraction.name, source)
            ? ["name resembles an organisation or source"]
            : []),
          ...(extraction.confidence < (d.autoMergeThreshold ?? 0.85)
            ? ["confidence below auto-merge threshold"]
            : []),
          ...(extraction.confidence >= (d.autoMergeThreshold ?? 0.85) &&
          extraction.confidence < (d.autoPromoteThreshold ?? 0.9)
            ? ["confidence below auto-promote threshold"]
            : []),
          ...(!extraction.specs.length
            ? ["no structured facts to merge: mention-only candidate"]
            : []),
          ...(extraction.specs.some((spec) => !spec.evidence)
            ? ["some specs lack quoted evidence"]
            : []),
        ]),
      ],
    },
    status: "pending",
  };
  const suppressed = suppressedNameKeys(d.candidates.list(), d.drones.list());
  if (!extraction.matchId) {
    const inferredMatchId = findExistingSystemByIdentity(extraction, catalog);
    if (
      inferredMatchId &&
      extraction.confidence >= d.autoMergeThreshold &&
      !refusedEntryId &&
      !takenBackFrom(d, context.dispatchId, inferredMatchId) &&
      !otherMediumThan(d, inferredMatchId, own) &&
      !collidesWithCatalog(extraction, catalog)
    ) {
      extraction.matchId = inferredMatchId;
      if (candidate.extraction) candidate.extraction.matchId = inferredMatchId;
    }
  }

  if (extraction.matchId && !doubt && extraction.confidence >= d.autoMergeThreshold) {
    describeCandidateOutput(candidate, context.processingAttempt, "merged");
    // The guard above (re-checked synchronously, no awaits since) guarantees this exists.
    const target = storedEntry(d.drones, extraction.matchId)!;
    const specsBefore = target.specs.length;
    // Only this post's new claims are verified, against this post's text: an older claim checked
    // against a newer article would be judged on the wrong evidence. The set is read from `base`
    // because a replay after a conflict receives the stored copy, which may carry a claim another
    // writer added while this one was in flight.
    const applyMerge = (base: Drone) =>
      verifyNewClaims(
        recordOrigin(
          mergeDroneIntelligence(
            withNormalizedRf(
              mergeSpecs(base, extraction.specs, source, {
                ...claimProcessingRef(candidate, "processing"),
                ...(context.dispatchId ? { sourceId: context.dispatchId } : {}),
                ...(context.publishedAt ? { publishedAt: context.publishedAt } : {}),
                extractionConfidence: extraction.confidence,
                ...readBy(extraction),
                lineage: lineageOf(extraction, {
                  contentHash: context.contentHash,
                  hashProvenance: context.hashProvenance,
                  origins: context.origins,
                  photos: context.photos,
                  injectionSuspect: context.injectionSuspect,
                }),
              }),
              extraction,
            ),
            extraction,
            context.dispatchId,
            { source, ...(context.publishedAt ? { publishedAt: context.publishedAt } : {}) },
          ),
          extraction,
          candidate,
        ),
        claimIdsOf(base),
        own,
        catalogueOf(d.drones),
        undefined,
        context.imageText,
        d.held,
      );
    const merged = applyMerge(target);
    d.drones.upsert(merged, applyMerge);
    const post = { sourceId: context.dispatchId, source };
    const stated = statedParent(extraction, [
      { name: target.name, matchId: target.id },
      { name: extraction.name, matchId: extraction.matchId },
    ]);
    if (stated && !otherMediumThan(d, stated.id, own)) {
      const parent = storedEntry(d.drones, stated.id);
      if (parent)
        fileVariant(d.drones, parent, merged, {
          ...post,
          quote: stated.quote,
          reasoning: extraction.rationale,
        });
    }
    // The extraction already reports systems[] and variantOf; persist those as catalog
    // relations so counterpart links come from ingest instead of being hand-maintained.
    const counterpartIds = counterpartsIn(d, extraction, target.id, own);
    // As stored now: `merged` is older than the variant link just written.
    const stored = d.drones.get(merged.id) ?? merged;
    fileCounterparts(d.drones, stored, counterpartIds, { ...post, text: own });
    candidate.status = "merged";
    candidate.resolvedInto = target.id;
    candidate.resolvedBy = "auto";
    if (candidate.quality) candidate.quality.decision = "auto-merged";
    d.candidates.add(candidate);
    trace.specsMerged = merged.specs.length - specsBefore;
    return applyRelatedSystems(
      { kind: "auto-merged", droneId: target.id, candidate, trace },
      fullExtraction,
      source,
      d,
      context,
      degraded,
    );
  }
  // A name colliding with the catalog means the model missed a match; promoting it would
  // create a duplicate, so it goes to review instead.
  if (
    d.autoPromoteThreshold !== undefined &&
    !extraction.matchId &&
    !refusedEntryId &&
    extraction.name?.trim() &&
    extraction.confidence >= d.autoPromoteThreshold &&
    !collidesWithCatalog(extraction, catalog) &&
    !notASystemName(extraction.name, source) &&
    !suppressed.has(collisionKey(extraction.name))
  ) {
    describeCandidateOutput(candidate, context.processingAttempt, "promoted");
    d.candidates.add(candidate);
    const drone = promote(candidate, d, undefined, "processing");
    if (candidate.quality) candidate.quality.decision = "auto-promoted";
    d.candidates.update(candidate.id, { resolvedBy: "auto" });
    return applyRelatedSystems(
      {
        kind: "auto-promoted",
        droneId: drone.id,
        candidate: { ...candidate, status: "promoted", resolvedInto: drone.id, resolvedBy: "auto" },
        trace,
      },
      fullExtraction,
      source,
      d,
      context,
      degraded,
    );
  }
  if (d.autoDiscardThreshold !== undefined && extraction.confidence < d.autoDiscardThreshold) {
    candidate.status = "discarded";
    candidate.resolvedBy = "auto";
    if (candidate.quality) candidate.quality.decision = "auto-discarded";
    // A nameless, system-less, matchless extraction has nothing to attribute, review or merge:
    // storing it only grew the discard pile (2,060 nameless rows of 3,224 discarded, measured
    // live). The outcome still lands on the dispatch; no candidate row is recorded. A screen
    // that matched or named something keeps its audit row.
    const keep = Boolean(extraction.name || extraction.systems?.length || extraction.matchId);
    describeCandidateOutput(
      candidate,
      context.processingAttempt,
      "discarded",
      keep ? "queued" : "none",
    );
    if (keep) d.candidates.add(candidate);
    return applyRelatedSystems(
      { kind: "auto-discarded", candidate, trace },
      fullExtraction,
      source,
      d,
      context,
      degraded,
    );
  }
  if (candidate.quality) candidate.quality.decision = "queued";
  describeCandidateOutput(candidate, context.processingAttempt, "queued");
  d.candidates.add(candidate);
  return applyRelatedSystems(
    { kind: "queued", candidate, trace },
    fullExtraction,
    source,
    d,
    context,
    degraded,
  );
}
