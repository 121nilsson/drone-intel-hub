import { relationDemotionInForce, variantClaim } from "./relation-auto";
import {
  type Drone,
  type Extraction,
  type PayloadObservation,
  type SensorObservation,
  type SupplyComponent,
  type OrganizationLink,
  organizationKey,
} from "./types";
import { declined, relationProblem, storedEdges } from "./system-hierarchy";
import { intakeAliasClaims, type AliasIntakeContext } from "./alias-claims";
import { addReportedEvents } from "./reported-events";

const norm = (s: string) => s.trim().toLowerCase();

function uniqueBy<T>(current: T[], incoming: T[], key: (value: T) => string): T[] {
  const out = [...current];
  const seen = new Set(current.map(key));
  for (const value of incoming) {
    const id = key(value);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(value);
    }
  }
  return out;
}

/** What makes two observations one; the record of a merge names them the same way. */
export const componentKey = (c: SupplyComponent) =>
  `${norm(c.part)}|${norm(c.manufacturer)}|${norm(c.model ?? "")}`;
export const payloadKey = (p: PayloadObservation) =>
  `${norm(p.name)}|${p.weightKg ?? ""}|${p.quantity ?? ""}`;
export const sensorKey = (s: SensorObservation) =>
  `${s.category}|${norm(s.name)}|${norm(s.model ?? "")}`;

function components(
  current: SupplyComponent[],
  incoming: SupplyComponent[],
  sourceId?: string,
): SupplyComponent[] {
  return uniqueBy(
    current,
    incoming.map((c) => ({ ...c, ...(sourceId && !c.sourceId ? { sourceId } : {}) })),
    componentKey,
  );
}

function payloads(
  current: PayloadObservation[],
  incoming: PayloadObservation[],
  sourceId?: string,
): PayloadObservation[] {
  return uniqueBy(
    current,
    incoming.map((p) => ({ ...p, ...(sourceId && !p.sourceId ? { sourceId } : {}) })),
    payloadKey,
  );
}

function sensors(
  current: SensorObservation[],
  incoming: SensorObservation[],
  sourceId?: string,
): SensorObservation[] {
  return uniqueBy(
    current,
    incoming.map((s) => ({ ...s, ...(sourceId && !s.sourceId ? { sourceId } : {}) })),
    sensorKey,
  );
}

function mergeOrganizationLinks(
  existing: OrganizationLink[] | undefined,
  incoming: OrganizationLink[] | undefined,
  now: string,
): OrganizationLink[] {
  // Copies: a link updated below must not change the entry it was read from.
  const out: OrganizationLink[] = (existing ?? []).map((link) => ({ ...link }));
  const byId = new Map(out.map((link) => [`${link.organizationId}|${link.role}`, link]));
  for (const link of incoming ?? []) {
    const normalized: OrganizationLink = {
      ...link,
      organizationId: link.organizationId || organizationKey(link.name),
      name: link.name.trim(),
      firstSeen: link.firstSeen ?? now,
      lastSeen: now,
    };
    const key = `${normalized.organizationId}|${normalized.role}`;
    const current = byId.get(key);
    if (current) {
      current.name = current.name || normalized.name;
      if (normalized.country) current.country = current.country ?? normalized.country;
      // Do not overwrite established identity or evidence; only update recency on re-assertion.
      if (!link.firstSeen) current.lastSeen = now;
      const mergedConfidence = Math.max(current.confidence ?? 0, normalized.confidence ?? 0);
      if (mergedConfidence) current.confidence = mergedConfidence;
      if (!current.evidence && normalized.evidence) current.evidence = normalized.evidence;
      if (!current.source && normalized.source) current.source = normalized.source;
    } else {
      byId.set(key, { ...normalized, firstSeen: normalized.firstSeen ?? now });
      out.push(byId.get(key)!);
    }
  }
  return out;
}

/** Where a merged post's suggestions came from, same convention as the other claim sources. */
export interface MergeProvenance {
  source?: string;
  sourceCandidateId?: string;
  /** When the post was published: an event's "yesterday" or "12 March" is placed against it. */
  publishedAt?: string;
}

/** Conservative enrichment: fill gaps and union observations; never replace established identity. */
export function mergeDroneIntelligence(
  drone: Drone,
  extraction: Extraction,
  sourceId?: string,
  provenance?: MergeProvenance,
): Drone {
  // Model-suggested aliases arrive as unapproved candidates behind the claim system; the flat
  // list migrates on the entry's first merge, so every consumer keeps reading the same
  // verified-only view through `aliases`.
  const ctx: AliasIntakeContext = {
    at: new Date().toISOString(),
    ...(sourceId ? { sourceId } : {}),
    ...(provenance?.source ? { source: provenance.source } : {}),
    ...(provenance?.sourceCandidateId ? { sourceCandidateId: provenance.sourceCandidateId } : {}),
  };
  const withAliases = intakeAliasClaims(drone, extraction.aliases ?? [], ctx);
  const operators = [...new Set([...drone.operators, ...extraction.operators])];
  const now = new Date().toISOString();
  const incomingLinks = extraction.manufacturer
    ? [
        {
          organizationId: organizationKey(extraction.manufacturer),
          name: extraction.manufacturer,
          role: "manufacturer" as const,
          evidence: extraction.rationale,
          firstSeen: now,
          lastSeen: now,
        },
      ]
    : [];
  const organizationLinks = mergeOrganizationLinks(drone.organizationLinks, incomingLinks, now);
  const withEvents = addReportedEvents(withAliases, extraction.events, {
    source: provenance?.source ?? "unknown",
    ...(sourceId ? { sourceId } : {}),
    date: now,
    ...(provenance?.publishedAt ? { publishedAt: provenance.publishedAt } : {}),
    ...(extraction.metadata?.engine ? { extractionEngine: extraction.metadata.engine } : {}),
    ...(extraction.metadata?.model ? { model: extraction.metadata.model } : {}),
  });
  return {
    ...withEvents,
    operators,
    ...(drone.manufacturer || !extraction.manufacturer
      ? {}
      : { manufacturer: extraction.manufacturer }),
    ...(organizationLinks.length ? { organizationLinks } : {}),

    ...((drone.propulsion && drone.propulsion !== "Unknown") || !extraction.propulsion
      ? {}
      : { propulsion: extraction.propulsion }),
    ...(drone.installation || !extraction.installation
      ? {}
      : { installation: extraction.installation }),
    components: components(drone.components, extraction.components ?? [], sourceId),
    payloads: payloads(drone.payloads ?? [], extraction.payloads ?? [], sourceId),
    sensors: sensors(drone.sensors ?? [], extraction.sensors ?? [], sourceId),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * File `child` under `parent`. Nothing is written when the relation was turned down, when the system
 * returned it to candidate (a report's say-so is one source; the relation loop needs two), when it
 * would make a loop, or the child already belongs to a different parent: the pair comes back unchanged. The
 * catalogue is only needed to see a loop beyond the pair itself.
 */
export function linkVariant(
  parent: Drone,
  child: Drone,
  catalog: readonly Drone[] = [parent, child],
): [Drone, Drone] {
  if (parent.id === child.id) return [parent, child];
  if (declined(child, parent.id, "variant_of")) return [parent, child];
  const stored = variantClaim(child, parent.id);
  if (stored && relationDemotionInForce(stored)) return [parent, child];
  if (child.variantOfId && child.variantOfId !== parent.id) return [parent, child];
  const linked = storedEdges(child).some((e) => e.to === parent.id && e.kind === "variant_of");
  if (!linked && relationProblem(child, parent, "variant_of", catalog)) return [parent, child];
  const now = new Date().toISOString();
  return [
    {
      ...parent,
      variantIds: [...new Set([...(parent.variantIds ?? []), child.id])],
      updatedAt: now,
    },
    { ...child, variantOfId: parent.id, updatedAt: now },
  ];
}
