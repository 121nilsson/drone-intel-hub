import { postTime } from "@/entities/dispatch/post-time";
import type { Drone, NameOf, SpecAttribute } from "@/entities/drone/types";
import { hasDesignation } from "@/entities/drone/named-part";
import { componentKey, makerKey } from "@/entities/drone/supply-pivot";
import { resolveRelations, type ResolvedEdge } from "@/entities/drone/system-hierarchy";
import { RELATION_LABEL } from "@/shared/ui/relation-labels";
import { consensus } from "@/entities/drone/consensus";
import type { RawDispatch as Dispatch } from "@/entities/dispatch/types";
import {
  intersectBands,
  linkIsFiber,
  effectiveIeeeBands,
  effectiveNatoBands,
} from "@/entities/normalization/rf";
import {
  ewMatrix,
  engageable,
  kineticEnvelope,
  type ThreatVerdict,
  type KineticVerdict,
} from "@/entities/normalization/ew-matrix";
import {
  type GraphEdge,
  type DeepLink,
  type RelatedIntel,
  EDGE_TYPE_WEIGHTS,
  EDGE_TYPE_LABELS,
} from "./intel-graph.contracts";

/** Compute all related intelligence for a source entity */
export function computeRelatedIntel(
  sourceId: string,
  drones: Drone[],
  dispatches: Dispatch[],
  _specs: SpecAttribute[], // reserved for future spec-key queries
  nameOf: NameOf = (d) => d.name,
): RelatedIntel {
  const edges: GraphEdge[] = [];

  // Find the source drone if it's a drone ID
  const sourceDrone = drones.find((d) => d.id === sourceId);

  if (sourceDrone) {
    // Relations resolved once: each resolution scans the whole catalogue.
    const relations = resolveRelations(sourceDrone, drones);
    // 1. Explicit counterparts
    edges.push(...computeCounterpartEdges(relations, sourceDrone, nameOf));

    // 2. RF overlap (computed)
    edges.push(...computeRfOverlapEdges(sourceDrone, drones, nameOf));

    // 3. EW interactions (jammers/radars)
    edges.push(...computeEwEdges(sourceDrone, drones, nameOf));

    // 4. Shared components (supply chain)
    edges.push(...computeComponentEdges(sourceDrone, drones, nameOf));

    // 5. Shared operators
    edges.push(...computeOperatorEdges(sourceDrone, drones, nameOf));

    // 6. Variant lineage (parent/variants)
    edges.push(...computeLineageEdges(relations, nameOf));

    // 7. Spec disputes
    edges.push(...computeSpecDisputeEdges(sourceDrone, nameOf));

    // 8. Shared reference (Wikipedia/Wikidata)
    edges.push(...computeReferenceEdges(sourceDrone, drones, nameOf));
  }

  // 9. Event correlation (if source is a dispatch)
  const sourceDispatch = dispatches.find((d) => d.id === sourceId);
  if (sourceDispatch) {
    edges.push(...computeEventCorrelationEdges(sourceDispatch, dispatches));
  }

  // Deduplicate and rank
  const ranked = rankAndDedupe(edges);

  return {
    sourceId,
    edges: ranked,
    computedAt: Date.now(),
  };
}

/** 1. Explicit counterpart links, from either side, through the one reader of relations. */
function computeCounterpartEdges(
  relations: readonly ResolvedEdge[],
  source: Drone,
  nameOf: NameOf,
): GraphEdge[] {
  const edges: GraphEdge[] = [];

  for (const e of relations) {
    if (e.kind !== "counterpart_to") continue;
    const target = e.target;

    edges.push({
      type: "counterpart",
      targetId: target.id,
      targetLabel: nameOf(target),
      strength: 1.0,
      evidence: ["Explicit counterpart link"],
      deepLink: makeCounterpartDeepLink(source.id, target.id),
    });
  }

  return edges;
}

/** 2. RF frequency overlap */
function computeRfOverlapEdges(source: Drone, drones: Drone[], nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];

  for (const target of drones) {
    if (target.id === source.id) continue;

    const overlaps = findRfOverlaps(source, target);
    if (overlaps.length === 0) continue;

    // Aggregate strength by max overlap percentage
    const maxOverlap = Math.max(...overlaps.map((o) => o.overlapPct));

    edges.push({
      type: "rf-overlap",
      targetId: target.id,
      targetLabel: nameOf(target),
      strength: maxOverlap,
      evidence: overlaps.map(
        (o) =>
          `${o.sourceRole}/${o.targetRole} · ${o.overlapStart === o.overlapEnd ? o.overlapStart : `${o.overlapStart}–${o.overlapEnd}`} MHz (${Math.round(o.overlapPct * 100)}% overlap)`,
      ),
      deepLink: makeCounterpartDeepLink(source.id, target.id, "#ew"),
    });
  }

  return edges;
}

interface RfOverlap {
  sourceRole: string;
  targetRole: string;
  overlapStart: number;
  overlapEnd: number;
  overlapPct: number;
}

function findRfOverlaps(a: Drone, b: Drone): RfOverlap[] {
  const overlaps: RfOverlap[] = [];

  for (const linkA of a.rf) {
    if (linkIsFiber(linkA)) continue;
    if (!linkA.freqMHz) continue;

    for (const linkB of b.rf) {
      if (linkIsFiber(linkB)) continue;
      if (!linkB.freqMHz) continue;

      const intersection = intersectBands(linkA.freqMHz, linkB.freqMHz);
      if (!intersection) continue;

      const [start, end] = intersection;
      const spanA = linkA.freqMHz[1] - linkA.freqMHz[0];
      const spanB = linkB.freqMHz[1] - linkB.freqMHz[0];
      const overlapSpan = end - start;
      // A link given as one frequency has no width: where it meets the other, all of it does.
      const narrower = Math.min(spanA, spanB);
      const overlapPct = narrower > 0 ? overlapSpan / narrower : 1;

      overlaps.push({
        sourceRole: linkA.role,
        targetRole: linkB.role,
        overlapStart: start,
        overlapEnd: end,
        overlapPct,
      });
    }
  }

  return overlaps;
}

/** 3. EW interactions (jammer ↔ link, radar ↔ airframe) */
function computeEwEdges(source: Drone, drones: Drone[], nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];

  for (const target of drones) {
    if (target.id === source.id) continue;

    // Source as target, target as attacker (jammer)
    const ew1 = ewMatrix(source, target);
    if (ew1.rows.length > 0) {
      const jammedRows = ew1.rows.filter((r) => r.verdict === "jammed");
      const contestedRows = ew1.rows.filter((r) => r.verdict === "contested");
      const fiberRows = ew1.rows.filter((r) => r.verdict === "fiber_immune");

      if (jammedRows.length > 0) {
        edges.push({
          type: "ew-interaction",
          targetId: target.id,
          targetLabel: nameOf(target),
          strength: 0.9,
          evidence: jammedRows.map((r) => `${r.role} jammed by ${nameOf(target)} (${r.rationale})`),
          deepLink: makeCounterpartDeepLink(source.id, target.id, "#ew"),
        });
      }
      if (contestedRows.length > 0) {
        edges.push({
          type: "ew-interaction",
          targetId: target.id,
          targetLabel: nameOf(target),
          strength: 0.7,
          evidence: contestedRows.map(
            (r) => `${r.role} contested by ${nameOf(target)} (${r.rationale})`,
          ),
          deepLink: makeCounterpartDeepLink(source.id, target.id, "#ew"),
        });
      }
      if (fiberRows.length > 0) {
        edges.push({
          type: "ew-interaction",
          targetId: target.id,
          targetLabel: nameOf(target),
          strength: 0.8,
          evidence: fiberRows.map(
            (r) => `${r.role} uses fiber tether — immune to ${nameOf(target)} jamming`,
          ),
          deepLink: makeCounterpartDeepLink(source.id, target.id, "#ew"),
        });
      }
    }

    // Kinetic envelope (source as target, target as defender). A computed comparison of published
    // figures, not a reported engagement: only when speed, ceiling and floor are all known and all
    // pass, so a missing floor or one check outside gives no edge.
    const kinetic = kineticEnvelope(source, target);
    if (engageable(kinetic)) {
      edges.push({
        type: "kinetic-envelope",
        targetId: target.id,
        targetLabel: nameOf(target),
        strength: 0.85,
        evidence: kinetic
          .filter((r) => r.verdict === "in_envelope")
          .map((r) => `${r.check}: ${r.rationale}`),
        deepLink: makeCounterpartDeepLink(source.id, target.id, "#ew"),
      });
    }
  }

  return edges;
}

/** 4. Shared components (supply chain) */
function computeComponentEdges(source: Drone, drones: Drone[], nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];

  if (!source.components.length) return edges;

  // "Engine / motor" of an unknown maker is on many entries and is no shared part: a part is shared
  // when its model (the part itself, for one named by its designation), or its known maker, is the same.
  type Component = Drone["components"][number];
  const maker = (c: Component) => makerKey(c.manufacturer);
  const known = (c: Component) => maker(c) !== "unknown";
  const identity = (c: Component) =>
    c.model || hasDesignation(c.part)
      ? componentKey(c)
      : known(c)
        ? `${componentKey(c)} | ${maker(c)}`
        : "";
  const sourceParts = new Set(source.components.map(identity).filter(Boolean));
  const sourceMakers = new Set(source.components.filter(known).map(maker));

  for (const target of drones) {
    if (target.id === source.id) continue;
    if (!target.components.length) continue;

    const sharedParts = [
      ...new Set(
        target.components.filter((c) => sourceParts.has(identity(c))).map((c) => c.model ?? c.part),
      ),
    ];
    const sharedManufacturers = [
      ...new Set(
        target.components
          .filter((c) => known(c) && sourceMakers.has(maker(c)))
          .map((c) => c.manufacturer),
      ),
    ];

    const evidence: string[] = [];
    if (sharedParts.length > 0) evidence.push(`Shared parts: ${sharedParts.join(", ")}`);
    if (sharedManufacturers.length > 0)
      evidence.push(`Shared manufacturers: ${sharedManufacturers.join(", ")}`);

    if (evidence.length > 0) {
      // Strength based on number of shared items
      const strength = Math.min(
        0.7 + sharedParts.length * 0.05 + sharedManufacturers.length * 0.03,
        0.85,
      );

      edges.push({
        type: "shared-component",
        targetId: target.id,
        targetLabel: nameOf(target),
        strength,
        evidence,
        deepLink: makeDossierDeepLink(target.id, "#supply"),
      });
    }
  }

  return edges;
}

/** 5. Shared operators */
function computeOperatorEdges(source: Drone, drones: Drone[], nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];

  if (!source.operators.length) return edges;

  const sourceOperators = new Set(source.operators);

  for (const target of drones) {
    if (target.id === source.id) continue;
    if (!target.operators.length) continue;

    const shared = target.operators.filter((o) => sourceOperators.has(o));
    if (shared.length === 0) continue;

    edges.push({
      type: "shared-operator",
      targetId: target.id,
      targetLabel: nameOf(target),
      strength: Math.min(0.5 + shared.length * 0.1, 0.8),
      evidence: [`Shared operators: ${shared.join(", ")}`],
      deepLink: makeDossierDeepLink(target.id, "#specs"),
    });
  }

  return edges;
}

/**
 * 6. Lineage and structure: family, derivation, subsystems, effectors, carriers - every typed
 * relation but counterparts, read through system-hierarchy.ts and named as the dossier names them.
 */
function computeLineageEdges(relations: readonly ResolvedEdge[], nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];
  for (const e of relations) {
    if (e.kind === "counterpart_to") continue;
    edges.push({
      type: "lineage",
      targetId: e.target.id,
      targetLabel: nameOf(e.target),
      // The family a system belongs to is the closest relation there is.
      strength: e.displayKind === "variant_of" ? 0.95 : 0.9,
      evidence: [RELATION_LABEL[e.displayKind].one],
      deepLink: makeDossierDeepLink(e.target.id, "#variants"),
    });
  }
  return edges;
}

/** 7. Spec disputes */
function computeSpecDisputeEdges(source: Drone, nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];

  for (const spec of source.specs) {
    // Check if this spec has disputed consensus
    // We need to import consensus here - but it's in entities/drone/consensus
    // For now, check if any claim has disputed flag
    const hasDispute = consensus(spec).disputed;
    if (!hasDispute) continue;

    edges.push({
      type: "spec-dispute",
      targetId: `spec:${source.id}:${spec.key}`,
      targetLabel: `${nameOf(source)} — ${spec.label}`,
      strength: 0.75,
      evidence: [`${spec.label} disputed across ${spec.claims.length} sources`],
      deepLink: makeSpecsDeepLink(source.id, spec.key),
    });
  }

  return edges;
}

/** 8. Shared reference (Wikipedia/Wikidata) */
function computeReferenceEdges(source: Drone, drones: Drone[], nameOf: NameOf): GraphEdge[] {
  const edges: GraphEdge[] = [];

  if (!source.reference?.url) return edges;

  // Extract Wikidata ID if present
  const wikidataMatch = source.reference.url.match(/wikidata\.org\/wiki\/(Q\d+)/);
  const wikiTitleMatch = source.reference.url.match(/wikipedia\.org\/wiki\/([^#?]+)/);

  for (const target of drones) {
    if (target.id === source.id) continue;
    if (!target.reference?.url) continue;

    let shared = false;
    let evidence = "";

    if (wikidataMatch) {
      const targetWikidata = target.reference.url.match(/wikidata\.org\/wiki\/(Q\d+)/);
      if (targetWikidata && targetWikidata[1] === wikidataMatch[1]) {
        shared = true;
        evidence = `Same Wikidata item (${wikidataMatch[1]})`;
      }
    }

    if (!shared && wikiTitleMatch) {
      const targetWiki = target.reference.url.match(/wikipedia\.org\/wiki\/([^#?]+)/);
      if (targetWiki && targetWiki[1] === wikiTitleMatch[1]) {
        shared = true;
        evidence = `Same Wikipedia article`;
      }
    }

    if (shared) {
      edges.push({
        type: "reference-shared",
        targetId: target.id,
        targetLabel: nameOf(target),
        strength: 0.5,
        evidence: [evidence],
        deepLink: makeDossierDeepLink(target.id, "#specs"),
      });
    }
  }

  return edges;
}

/** 9. Event correlation (same dispatch event) */
function computeEventCorrelationEdges(source: Dispatch, dispatches: Dispatch[]): GraphEdge[] {
  const edges: GraphEdge[] = [];

  if (!source.eventId) return edges;

  const sameEvent = dispatches.filter((d) => d.eventId === source.eventId && d.id !== source.id);

  for (const related of sameEvent) {
    edges.push({
      type: "event-correlation",
      targetId: related.id,
      targetLabel: `${related.sourceName} · ${new Date(postTime(related)).toLocaleDateString()}`,
      strength: 0.6,
      evidence: [`Same event (${sameEvent.length + 1} outlets)`],
      deepLink: makeDispatchDeepLink(related.id),
    });
  }

  return edges;
}

/** Rank edges by strength * type weight, deduplicate by targetId+type */
function rankAndDedupe(edges: GraphEdge[]): GraphEdge[] {
  const seen = new Map<string, GraphEdge>();

  for (const edge of edges) {
    const key = `${edge.type}:${edge.targetId}`;
    const existing = seen.get(key);
    const weight = EDGE_TYPE_WEIGHTS[edge.type] ?? 0.5;
    const score = edge.strength * weight;

    if (!existing) {
      seen.set(key, edge);
    } else {
      const existingWeight = EDGE_TYPE_WEIGHTS[existing.type] ?? 0.5;
      const existingScore = existing.strength * existingWeight;
      if (score > existingScore) {
        seen.set(key, edge);
      }
    }
  }

  return Array.from(seen.values()).sort((a, b) => {
    const weightA = EDGE_TYPE_WEIGHTS[a.type] ?? 0.5;
    const weightB = EDGE_TYPE_WEIGHTS[b.type] ?? 0.5;
    const scoreA = a.strength * weightA;
    const scoreB = b.strength * weightB;
    return scoreB - scoreA;
  });
}

/** Deep link builders */
function makeCounterpartDeepLink(a: string, b: string, hash = ""): DeepLink {
  return {
    route: "/counterparts",
    search: { a, b },
    hash,
  };
}

function makeDossierDeepLink(id: string, hash = ""): DeepLink {
  return {
    route: `/systems/${id}`,
    hash,
  };
}

function makeSpecsDeepLink(droneId: string, specKey: string): DeepLink {
  return {
    route: "/specs",
    search: { drone: droneId, q: specKey },
    hash: `#spec-${specKey}`,
  };
}

function makeDispatchDeepLink(dispatchId: string): DeepLink {
  return {
    route: "/dispatches",
    search: { q: dispatchId },
  };
}
