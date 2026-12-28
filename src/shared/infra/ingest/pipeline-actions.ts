import { systemSlug } from "@/entities/drone/name-key";
import type { Candidate, Drone, Extraction } from "@/entities/drone/types";
import type { PipelineDeps } from "./pipeline-types";
import {
  applyNormalization,
  linkVariantReplay,
  lineageOf,
  withCounterparts,
  withNormalizedRf,
  readBy,
} from "./pipeline-internal";
import { counterpartIdsFor, linkCounterparts } from "@/entities/drone/relations";
import { catalogueOf, storedEntry } from "@/shared/infra/catalog-view";
import {
  linkVariant,
  mergeDroneIntelligence,
  withObservations,
} from "@/entities/drone/merge-intelligence";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import { addReportedEvents } from "@/entities/drone/reported-events";
import { organizationKey } from "@/entities/drone/types";
import { buildConflictMap, intakeAliasClaims } from "@/entities/drone/alias-claims";
import { toRFLink } from "@/entities/normalization/apply";
import { verifyNewClaims } from "@/entities/drone/verification";
import { originFor, UNKNOWN_ORIGIN, withOriginClaim } from "@/entities/drone/origin-audit";
import { operatorsFor } from "@/entities/drone/operator-audit";
import { factKeys, without } from "@/entities/drone/intake-record";
import { claimProcessingRef } from "./processing-lineage";

/**
 * The entry with this report's reading of its origin recorded (entities/drone/origin-audit.ts),
 * so a wrong first reading can be noticed by the reports that come after it.
 */
export function recordOrigin(drone: Drone, e: Extraction, c: Candidate): Drone {
  const country = originFor(e, drone);
  if (!country) return drone;
  return withOriginClaim(drone, {
    country,
    source: c.source,
    ...(c.dispatchId ? { sourceId: c.dispatchId } : {}),
    candidateId: c.id,
    at: c.createdAt,
  });
}

/** A promoted entry has no prior claims, so every claim it carries is new. */
const NO_CLAIMS: ReadonlySet<string> = new Set();

/** Claim ids already on an entry, so a merge verifies only what it added. */
export const claimIdsOf = (drone: Drone): Set<string> =>
  new Set(drone.specs.flatMap((s) => s.claims.flatMap((c) => (c.id ? [c.id] : []))));

/**
 * Where a queued item's claims came from: the post, and the engine and model that read it. Promote
 * and merge used to drop all three, so a claim from the queue could not be checked against its
 * post, nor read by a second model guaranteed to be a different one.
 */
export const provenanceOf = (c: Candidate) => ({
  ...(c.dispatchId ? { sourceId: c.dispatchId } : {}),
  ...(c.publishedAt ? { publishedAt: c.publishedAt } : {}),
  ...readBy(c.extraction),
  // A queued candidate carries the dispatch hash and its declared implementation; promote and
  // merge copy them instead of recomputing a fingerprint at resolution time.
  lineage: lineageOf(c.extraction, {
    ...(c.contentHash !== undefined ? { contentHash: c.contentHash } : {}),
    ...(c.origins?.length ? { origins: c.origins } : {}),
    ...(c.photos?.length ? { photos: c.photos } : {}),
    ...(c.injectionSuspect ? { injectionSuspect: true } : {}),
    ...(c.contentHash !== undefined && c.hashProvenance !== undefined
      ? { hashProvenance: c.hashProvenance }
      : {}),
  }),
});

export function promote(
  c: Candidate,
  d: Pick<PipelineDeps, "drones" | "candidates" | "taxonomies" | "held">,
  nameOverride?: string,
  application: "processing" | "later_resolution" = "later_resolution",
): Drone {
  const e = applyNormalization(c.extraction, d.taxonomies?.terms()).extraction;
  const name =
    nameOverride?.trim() ||
    e.name ||
    `Uncataloged ${e.domain ?? "system"} ${c.id.slice(0, 4).toUpperCase()}`;
  const now = new Date().toISOString();
  const observed = withObservations({}, e, c.dispatchId);
  const base: Drone = {
    id: `${systemSlug(name)}-${c.id.slice(0, 4)}`,
    name,
    // Alias suggestions from the promoted post land as candidates carrying their source and
    // any collision with the current catalog: verified-only identity, nothing auto-approves.
    aliases: [],
    domain: e.domain ?? "Multi",
    // This system's own origin: in a digest the top-level one is often another system's.
    origin: originFor(e, { name }) ?? UNKNOWN_ORIGIN,
    ...(e.manufacturer
      ? {
          manufacturer: e.manufacturer,
          organizationLinks: [
            {
              organizationId: organizationKey(e.manufacturer),
              name: e.manufacturer,
              role: "manufacturer",
              source: c.source,
              firstSeen: now,
              lastSeen: now,
            },
          ],
        }
      : {}),
    // Likewise its own: the top-level list belongs to the post.
    operators: operatorsFor(e, { name }),
    propulsion: e.propulsion ?? "Unknown",
    ...(e.propulsionId ? { propulsionId: e.propulsionId } : {}),
    ...(e.installation?.trim() ? { installation: e.installation.trim() } : {}),
    ...(e.installationId ? { installationId: e.installationId } : {}),
    summary: c.raw.slice(0, 200),
    specs: [],
    rf: (e.rf ?? []).map(toRFLink),
    components: observed.components,
    ...(observed.payloads.length ? { payloads: observed.payloads } : {}),
    ...(observed.sensors.length ? { sensors: observed.sensors } : {}),
    evolution: [
      { date: now, kind: "other", description: "Promoted from intake queue", source: c.source },
    ],
    counterpartIds: [],
    createdAt: now,
    updatedAt: now,
  };
  const withAliases = intakeAliasClaims(base, e.aliases ?? [], {
    at: now,
    ...(c.source ? { source: c.source } : {}),
    sourceCandidateId: c.id,
    ...(c.dispatchId ? { sourceId: c.dispatchId } : {}),
    conflicts: buildConflictMap(catalogueOf(d.drones), base.id),
  });
  // The post id goes on every claim, so a later verifier run can find the post again.
  const drone = verifyNewClaims(
    addReportedEvents(
      mergeSpecs(recordOrigin(withAliases, e, c), e.specs, c.source, {
        ...provenanceOf(c),
        ...claimProcessingRef(c, application),
        extractionConfidence: e.confidence,
      }),
      e.events,
      {
        source: c.source,
        ...(c.dispatchId ? { sourceId: c.dispatchId } : {}),
        date: now,
        ...(c.publishedAt ? { publishedAt: c.publishedAt } : {}),
        ...(e.metadata?.engine ? { extractionEngine: e.metadata.engine } : {}),
        ...(e.metadata?.model ? { model: e.metadata.model } : {}),
      },
    ),
    NO_CLAIMS,
    c.raw,
    catalogueOf(d.drones),
    undefined,
    c.imageText,
    d.held,
  );
  d.drones.upsert(drone);
  // A promoted system often arrives alongside ones already catalogued ("Shahed-136 seen
  // with Geran-2"), so seed its relations from the same systems[] the auto-merge path uses.
  const counterpartIds = counterpartIdsFor(e, catalogueOf(d.drones), drone.id);
  // The stored documents, not the view: each changed entry is written back as it is.
  const changed = linkCounterparts(drone, counterpartIds, d.drones.list());
  for (const c2 of changed) {
    const gained = c2.id === drone.id ? counterpartIds : [drone.id];
    d.drones.upsert(c2, (fresh) =>
      withCounterparts(
        fresh,
        gained.filter((id) => id !== fresh.id && d.drones.get(id)),
      ),
    );
  }
  const variantOf = e.systems?.find((s) => s.name.toLowerCase() === name.toLowerCase())?.variantOf;
  if (variantOf) {
    const parent = storedEntry(d.drones, variantOf);
    const child = d.drones.get(drone.id);
    if (parent && child) {
      for (const linked of linkVariant(parent, child, catalogueOf(d.drones)))
        d.drones.upsert(linked, (fresh) => linkVariantReplay(fresh, parent.id, child.id, d.drones));
    }
  }
  d.candidates.update(c.id, { status: "promoted", resolvedInto: drone.id });
  // Return the linked version so callers don't hold a stale copy without counterpartIds.
  return changed.find((x) => x.id === drone.id) ?? drone;
}

/** The entry with everything a queued reading states (`e`, normalized) merged in, unverified. */
export const mergeFacts = (base: Drone, c: Candidate, e: Extraction): Drone =>
  recordOrigin(
    mergeDroneIntelligence(
      withNormalizedRf(
        mergeSpecs(base, e.specs, c.source, {
          ...provenanceOf(c),
          ...claimProcessingRef(c, "later_resolution"),
          extractionConfidence: e.confidence,
        }),
        e,
      ),
      e,
      c.dispatchId,
      {
        source: c.source,
        sourceCandidateId: c.id,
        ...(c.publishedAt ? { publishedAt: c.publishedAt } : {}),
      },
    ),
    e,
    c,
  );

/** Merges the reading and returns the facts it added, which the entry's evolution line keeps too. */
export function mergeInto(
  c: Candidate,
  droneId: string,
  d: Pick<PipelineDeps, "drones" | "candidates" | "taxonomies" | "held">,
): string[] | undefined {
  const target = storedEntry(d.drones, droneId);
  if (!target) return undefined;
  const extracted = applyNormalization(c.extraction, d.taxonomies?.terms()).extraction;
  const applyMerge = (base: Drone): Drone => {
    // Read from `base`, not from the caller's `target`: a replay after a conflict is handed the
    // stored copy, which may carry a claim another writer just added. That claim came from a
    // different post, so it must not be checked against this one's text.
    const knownClaimIds = claimIdsOf(base);
    const known = factKeys(base);
    const merged = mergeFacts(base, c, extracted);
    const added = [...without(factKeys(merged), known)];
    merged.evolution = [
      ...merged.evolution,
      {
        date: new Date().toISOString(),
        kind: "other",
        description: `Merged intake: ${c.extraction.rationale}`,
        source: c.source,
        intake: { candidateId: c.id, added },
      },
    ];
    return verifyNewClaims(
      merged,
      knownClaimIds,
      c.raw,
      catalogueOf(d.drones),
      undefined,
      c.imageText,
      d.held,
    );
  };
  const merged = applyMerge(target);
  d.drones.upsert(merged, applyMerge);
  d.candidates.update(c.id, { status: "merged", resolvedInto: target.id });
  return merged.evolution.at(-1)?.intake?.added;
}
export function recordMention(
  c: Candidate,
  droneId: string,
  d: Pick<PipelineDeps, "drones" | "candidates">,
): Drone | undefined {
  const target = storedEntry(d.drones, droneId);
  if (!target) return undefined;
  const now = new Date().toISOString();
  const apply = (fresh: Drone): Drone => {
    const already = fresh.evolution.some(
      (e) => e.date === now && e.kind === "mention" && e.source === c.source,
    );
    if (already) return fresh;
    return {
      ...fresh,
      evolution: [
        ...fresh.evolution,
        {
          date: now,
          kind: "mention" as const,
          description: "Mentioned in source: " + (c.source || "unknown source"),
          source: c.source,
        },
      ],
      updatedAt: now,
    };
  };
  const recorded = apply(target);
  d.drones.upsert(recorded, apply);
  d.candidates.update(c.id, { status: "merged", resolvedInto: target.id, resolvedBy: "analyst" });
  return recorded;
}
