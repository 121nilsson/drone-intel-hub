export type GraphEdgeType =
  | "counterpart" // Explicitly linked as variant/adversary
  | "rf-overlap" // Shared frequency band (computed)
  | "ew-interaction" // Jammer band ↔ link band (computed)
  | "kinetic-envelope" // Target inside a defender's published envelope (computed)
  | "spec-dispute" // Consensus flagged disputed
  | "shared-component" // Same manufacturer/part
  | "shared-operator" // Same battlefield operator
  | "event-correlation" // Same dispatch event
  | "lineage" // Parent/variant relationship
  | "reference-shared"; // Same Wikipedia/Wikidata source

export interface GraphEdge {
  type: GraphEdgeType;
  targetId: string; // Drone ID or SpecAttribute key
  targetLabel: string; // Human label for UI
  /**
   * 0–1, used to rank edges. For most kinds it is a fixed weight per rule, not a measurement, so
   * it is never shown as a percentage: `edgeFigure` says what, if anything, is shown.
   */
  strength: number;
  evidence: string[]; // Provenance: "900 MHz band overlap", "3 sources dispute range"
  deepLink: DeepLink; // Where clicking goes
}

export interface DeepLink {
  route: string; // "/counterparts" | "/specs" | "/systems/$id" | "/dispatches"
  search?: Record<string, string>; // { a: "id1", b: "id2" } | { q: "range", drone: "id" }
  hash?: string; // "#specs" | "#rf" | "#ew" | "#timeline"
  scrollTo?: string; // Element ID or selector
}

export interface RelatedIntel {
  sourceId: string; // Current entity (drone ID, dispatch ID, spec key)
  edges: GraphEdge[];
  computedAt: number;
}

// Type weights for ranking edges. A shared band or operator links a system to hundreds of others and
// says little about any one of them, so those rank under every link of substance.
export const EDGE_TYPE_WEIGHTS: Record<GraphEdgeType, number> = {
  counterpart: 1.0,
  "ew-interaction": 0.95,
  "kinetic-envelope": 0.8,
  "rf-overlap": 0.4,
  lineage: 0.9,
  "spec-dispute": 0.75,
  "shared-component": 0.7,
  "shared-operator": 0.35,
  "event-correlation": 0.6,
  "reference-shared": 0.45,
};

// Human-readable labels for edge types
export const EDGE_TYPE_LABELS: Record<GraphEdgeType, string> = {
  counterpart: "Counterpart",
  "rf-overlap": "RF Overlap",
  "ew-interaction": "EW (computed)",
  "kinetic-envelope": "In envelope (computed)",
  "spec-dispute": "Spec Dispute",
  "shared-component": "Shared Component",
  "shared-operator": "Shared Operator",
  "event-correlation": "Same Event",
  lineage: "Variant Family",
  "reference-shared": "Shared Reference",
};

// Icon mapping for edge types
export const EDGE_TYPE_ICONS: Record<GraphEdgeType, string> = {
  counterpart: "⚔️",
  "rf-overlap": "📡",
  "ew-interaction": "🛡️",
  "kinetic-envelope": "🎯",
  "spec-dispute": "⚠️",
  "shared-component": "🔧",
  "shared-operator": "🎖️",
  "event-correlation": "📰",
  lineage: "🌿",
  "reference-shared": "📖",
};

/**
 * The figure shown beside an edge, when it has one. Only a band overlap is a measured share; every
 * other strength is a fixed rule weight, and printing it as "85 %" would read as a confidence the
 * system never computed.
 */
export function edgeFigure(edge: Pick<GraphEdge, "type" | "strength">): string | undefined {
  return edge.type === "rf-overlap" ? `${Math.round(edge.strength * 100)}% overlap` : undefined;
}
