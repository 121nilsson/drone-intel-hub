import type { Candidate, Drone, Extraction, SystemExtraction } from "@/entities/drone/types";
import type {
  AnalysisContext,
  PipelineDeps,
  PipelinePrimaryResult,
  PipelineResult,
} from "./pipeline-types";
import {
  collidesWithCatalog,
  notASystemName,
  otherMediumThan,
  suppressedNameKeys,
  takenBackFrom,
} from "./pipeline-triage";
import {
  annotate,
  applyNormalization,
  collisionKey,
  fileVariant,
  lineageOf,
  withNormalizedRf,
  readBy,
} from "./pipeline-internal";
import { claimIdsOf, promote, recordOrigin } from "./pipeline-actions";
import { verifyNewClaims } from "@/entities/drone/verification";
import { linkQuotes, readingsOfSystem } from "@/entities/drone/link-citations";
import { mergeDroneIntelligence } from "@/entities/drone/merge-intelligence";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import { toRFLink } from "@/entities/normalization/apply";
import { claimProcessingRef, describeCandidateOutput } from "./processing-lineage";
import { catalogueOf, storedEntry } from "@/shared/infra/catalog-view";

/**
 * One system's slice of a multi-system extraction, as a standalone extraction.
 *
 * `notes` are the degraded-tier notes from the parent ("tier-1 AI unavailable — ..."). A slice's
 * own rationale replaces the parent's, so without re-applying them a candidate built from a
 * failed AI call reads exactly like one the AI produced.
 */
export function extractionForSystem(
  parent: Extraction,
  s: SystemExtraction,
  notes: string[] = [],
): Extraction {
  return notes.reduce(
    (e, note) => (e.rationale?.includes(note) ? e : annotate(e, note)),
    sliceExtraction(parent, s),
  );
}

function sliceExtraction(parent: Extraction, s: SystemExtraction): Extraction {
  // A model may give the passage in one of the places it names the system, and not in the others.
  const { manufacturerEvidence, variantOfEvidence } = linkQuotes(s, [
    s,
    ...readingsOfSystem(parent, s),
  ]);
  return {
    name: s.name,
    aliases: s.aliases ?? [],
    ...(s.domain ? { domain: s.domain } : {}),
    ...(s.origin ? { origin: s.origin } : {}),
    ...(s.manufacturer ? { manufacturer: s.manufacturer } : {}),
    ...(manufacturerEvidence ? { manufacturerEvidence } : {}),
    operators: s.operators ?? [],
    ...(s.propulsion ? { propulsion: s.propulsion } : {}),
    ...(s.installation ? { installation: s.installation } : {}),
    specs: s.specs,
    rfBands: s.rfBands,
    systems: [
      {
        name: s.name,
        ...(s.matchId ? { matchId: s.matchId } : {}),
        ...(s.variantOf ? { variantOf: s.variantOf } : {}),
        ...(variantOfEvidence ? { variantOfEvidence } : {}),
        ...(s.matchedVia ? { matchedVia: s.matchedVia } : {}),
      },
    ],
    components: s.components ?? [],
    payloads: s.payloads ?? [],
    sensors: s.sensors ?? [],
    ...(s.events?.length ? { events: s.events } : {}),
    guidance: s.guidance ?? [],
    ...(s.matchId ? { matchId: s.matchId } : {}),
    confidence: s.confidence,
    rationale: s.rationale ?? parent.rationale,
    ...(parent.metadata ? { metadata: parent.metadata } : {}),
  };
}

export function applyRelatedSystems(
  primary: PipelinePrimaryResult,
  all: Extraction,
  source: string,
  d: PipelineDeps,
  context: AnalysisContext,
  notes: string[] = [],
): PipelineResult {
  const slices = all.systemExtractions ?? [];
  if (slices.length < 2) return primary;
  // Learned negatives, read once for the loop rather than per slice: the candidate list does not
  // change meaningfully between slices of one extraction.
  const suppressed = suppressedNameKeys(d.candidates.list(), d.drones.list());
  const primaryName = primary.candidate.extraction.name?.toLowerCase();
  const primaryMatch = primary.candidate.extraction.matchId;
  const relatedCandidates: Candidate[] = [];
  const droneIds = new Set<string>(
    primary.kind === "auto-merged" || primary.kind === "auto-promoted" ? [primary.droneId] : [],
  );

  for (const slice of slices) {
    if (
      (primaryMatch && slice.matchId === primaryMatch) ||
      (!primaryMatch && primaryName && slice.name.toLowerCase() === primaryName)
    )
      continue;
    const { matchId, ...read } = applyNormalization(
      extractionForSystem(all, slice, notes),
      d.taxonomies?.terms(),
    ).extraction;
    // Somebody took this post back out of that entry: it goes to the queue, still refused there.
    const refused = !!matchId && takenBackFrom(d, context.dispatchId, matchId);
    // Perhaps a namesake of the entry it is matched to: it waits for the model's word.
    const doubt = refused ? undefined : otherMediumThan(d, matchId, primary.candidate.raw);
    const extraction: Extraction = {
      ...(doubt ? annotate(read, doubt) : read),
      ...(matchId && !refused ? { matchId } : {}),
    };
    const candidate: Candidate = {
      id: crypto.randomUUID(),
      raw: primary.candidate.raw,
      ...(primary.candidate.imageText ? { imageText: primary.candidate.imageText } : {}),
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
      ...(refused ? { refusedEntryId: matchId, refusedBy: "analyst" } : {}),
      tier: primary.candidate.tier,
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
            ...(extraction.specs.some((s) => !s.evidence)
              ? ["some specs lack quoted evidence"]
              : []),
          ]),
        ],
      },
      status: "pending",
    };
    const target = extraction.matchId ? storedEntry(d.drones, extraction.matchId) : undefined;
    const targetName = target?.name.trim().toLowerCase() ?? "";
    const extractedName = (extraction.name ?? "").trim().toLowerCase();
    const isDistinctVariant =
      !!target &&
      extractedName.length > targetName.length &&
      extractedName.startsWith(targetName) &&
      /^(?:ace|edge|mse|block\s*\d+|series)$/.test(extractedName.slice(targetName.length).trim());
    if (
      extraction.matchId &&
      !doubt &&
      extraction.confidence >= d.autoMergeThreshold &&
      target &&
      !isDistinctVariant
    ) {
      if (target) {
        describeCandidateOutput(candidate, context.processingAttempt, "merged");
        // Only this slice's new claims are verified, against the post they came from. Read from
        // `base`, so a conflict replay never checks another writer's claim against this text.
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
            candidate.raw,
            catalogueOf(d.drones),
            undefined,
            candidate.imageText,
            d.held,
          );
        const merged = applyMerge(target);
        d.drones.upsert(merged, applyMerge);
        if (slice.variantOf && !otherMediumThan(d, slice.variantOf, candidate.raw)) {
          const parent = storedEntry(d.drones, slice.variantOf);
          if (parent)
            fileVariant(d.drones, parent, merged, {
              sourceId: context.dispatchId,
              source,
              quote: extraction.systems?.[0]?.variantOfEvidence,
              reasoning: extraction.rationale,
            });
        }
        candidate.status = "merged";
        candidate.resolvedInto = target.id;
        candidate.resolvedBy = "auto";
        if (candidate.quality) candidate.quality.decision = "auto-merged";
        droneIds.add(target.id);
      }
    } else if (
      d.autoPromoteThreshold !== undefined &&
      !refused &&
      !doubt &&
      extraction.name &&
      extraction.confidence >= d.autoPromoteThreshold &&
      !collidesWithCatalog(extraction, catalogueOf(d.drones)) &&
      !notASystemName(extraction.name, source) &&
      !suppressed.has(collisionKey(extraction.name))
    ) {
      describeCandidateOutput(candidate, context.processingAttempt, "promoted");
      d.candidates.add(candidate);
      const promoted = promote(candidate, d, undefined, "processing");
      // Persisted, not just set on the local object: add() has already written the candidate.
      d.candidates.update(candidate.id, { resolvedBy: "auto" });
      candidate.status = "promoted";
      candidate.resolvedInto = promoted.id;
      candidate.resolvedBy = "auto";
      if (candidate.quality) candidate.quality.decision = "auto-promoted";
      droneIds.add(promoted.id);
      relatedCandidates.push(candidate);
      continue;
    } else if (
      d.autoDiscardThreshold !== undefined &&
      extraction.confidence < d.autoDiscardThreshold
    ) {
      // Same gate as the primary candidate. Without it a single noisy post queued a dozen
      // near-zero-confidence slices for review, burying the candidates worth an analyst's time.
      candidate.status = "discarded";
      candidate.resolvedBy = "auto";
      if (candidate.quality) candidate.quality.decision = "auto-discarded";
    }
    if (!candidate.processingLineage)
      describeCandidateOutput(
        candidate,
        context.processingAttempt,
        candidate.status === "discarded" ? "discarded" : "queued",
      );
    d.candidates.add(candidate);
    relatedCandidates.push(candidate);
  }
  return {
    ...primary,
    ...(relatedCandidates.length ? { relatedCandidates } : {}),
    ...(droneIds.size ? { droneIds: [...droneIds] } : {}),
  };
}
