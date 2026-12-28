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
import { componentKey } from "./component-key";
import { operatorsFor } from "./operator-audit";
import { partSays, sameMaker } from "./named-part";
import { addObservations, withoutReadings, type ObservationRules } from "./observation-sources";
import { addCitation, citation } from "./link-citations";

const norm = (s: string) => s.trim().toLowerCase();

/** What makes two observations one; the record of a merge names them the same way. */
export const payloadKey = (p: PayloadObservation) =>
  `${norm(p.name)}|${p.weightKg ?? ""}|${p.quantity ?? ""}`;
export const sensorKey = (s: SensorObservation) =>
  `${s.category}|${norm(s.name)}|${norm(s.model ?? "")}`;

/** How the parts, payloads and sensors of an entry are told apart. */
export const PARTS: ObservationRules<SupplyComponent> = {
  key: componentKey,
  says: partSays,
  joins: (a, b) => sameMaker(a.manufacturer, b.manufacturer),
};
const PAYLOADS: ObservationRules<PayloadObservation> = { key: payloadKey };
const SENSORS: ObservationRules<SensorObservation> = { key: sensorKey };

type Observations = Pick<Drone, "components" | "payloads" | "sensors">;

/**
 * An entry's parts, payloads and sensors with a reading's added: what it lacks as new rows, and the
 * post recorded on the rows it has. For a new entry too, whose first post is a post like any other.
 */
export function withObservations(
  held: Partial<Observations>,
  read: Partial<Observations>,
  sourceId?: string,
): Required<Observations> {
  return {
    components: addObservations(held.components ?? [], read.components ?? [], PARTS, sourceId),
    payloads: addObservations(held.payloads ?? [], read.payloads ?? [], PAYLOADS, sourceId),
    sensors: addObservations(held.sensors ?? [], read.sensors ?? [], SENSORS, sourceId),
  };
}

type Mine = (o: { sourceId?: string; evidence?: string }) => boolean;

/** The entry without the readings of its parts, payloads and sensors that `mine` names. */
export function withoutObservations(d: Drone, mine: Mine): Drone {
  const components = withoutReadings(d.components, mine, partSays);
  const payloads = d.payloads && withoutReadings(d.payloads, mine);
  const sensors = d.sensors && withoutReadings(d.sensors, mine);
  if (components === d.components && payloads === d.payloads && sensors === d.sensors) return d;
  return {
    ...d,
    components,
    ...(payloads ? { payloads } : {}),
    ...(sensors ? { sensors } : {}),
  };
}

/**
 * The entry a post was read for again (`after`), with what the post's earlier reading said and the
 * new one says nothing about. A model lists a warhead in one reading and leaves the list out of the
 * next, and that is no word against the warhead: such a list takes back only what the post does not
 * hold the quote of. `answered` names the lists the new reading fills for any system. Those stand
 * alone, or a warhead now filed on the right system would stay on the wrong one too. `mine` names the
 * post's readings and `holds` whether it still has a quote.
 */
export function withUnansweredObservations(
  before: Drone,
  after: Drone,
  answered: ReadonlySet<keyof Observations>,
  mine: Mine,
  holds: (quote: string) => boolean,
  sourceId: string,
): Drone {
  const old = <T extends { kept?: unknown; also?: T[]; sourceId?: string; evidence?: string }>(
    list: keyof Observations,
    was: readonly T[] | undefined,
  ): T[] =>
    answered.has(list)
      ? []
      : (was ?? []).flatMap((row) =>
          row.kept
            ? []
            : [row, ...(row.also ?? [])]
                .filter((r) => mine(r) && !!r.evidence?.trim() && holds(r.evidence))
                .map(({ also: _others, ...r }) => r as T),
        );
  const back = {
    components: old("components", before.components),
    payloads: old("payloads", before.payloads),
    sensors: old("sensors", before.sensors),
  };
  if (!back.components.length && !back.payloads.length && !back.sensors.length) return after;
  return { ...after, ...withObservations(after, back, sourceId) };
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
      for (const cited of normalized.citations ?? [])
        current.citations = addCitation(current.citations ?? [], cited);
    } else {
      byId.set(key, { ...normalized, firstSeen: normalized.firstSeen ?? now });
      out.push(byId.get(key)!);
    }
  }
  return out;
}

/** The link to the maker a reading names, with what its post says of it. */
export function makerLinks(
  e: Pick<Extraction, "manufacturer" | "manufacturerEvidence" | "rationale">,
  sourceId: string | undefined,
  source: string | undefined,
  at: string,
): OrganizationLink[] {
  if (!e.manufacturer) return [];
  const cited = citation({
    sourceId,
    source,
    quote: e.manufacturerEvidence,
    reasoning: e.rationale,
    at,
  });
  return [
    {
      organizationId: organizationKey(e.manufacturer),
      name: e.manufacturer,
      role: "manufacturer",
      firstSeen: at,
      lastSeen: at,
      ...(cited ? { citations: [cited] } : {}),
    },
  ];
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
  const operators = [...new Set([...drone.operators, ...operatorsFor(extraction, drone)])];
  const now = new Date().toISOString();
  const incomingLinks = makerLinks(extraction, sourceId, provenance?.source, now);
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
    ...withObservations(drone, extraction, sourceId),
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
