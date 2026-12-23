import { EDGE_TYPE_WEIGHTS, type GraphEdge, type GraphEdgeType } from "./intel-graph.contracts";

/**
 * The strongest links of a system, one line per linked system, grouped by what the link is. A
 * shared radio band, a shared operator or a shared reference page alone is weak: hundreds of
 * systems have one, so those are counted and never fill the list. Pure.
 */
export const LINK_GROUPS = [
  { id: "family", label: "Family and variants" },
  { id: "countermeasures", label: "Countermeasures" },
  { id: "components", label: "Shared components" },
  { id: "other", label: "Other links" },
] as const;

export type LinkGroup = (typeof LINK_GROUPS)[number]["id"];

const GROUP_OF: Partial<Record<GraphEdgeType, LinkGroup>> = {
  lineage: "family",
  "ew-interaction": "countermeasures",
  "kinetic-envelope": "countermeasures",
  "shared-component": "components",
  counterpart: "other",
};
const WEAK: ReadonlySet<GraphEdgeType> = new Set([
  "rf-overlap",
  "shared-operator",
  "reference-shared",
]);

export interface SystemLink {
  id: string;
  label: string;
  /** The strongest tie: what the line says and where it goes. */
  edge: GraphEdge;
  /** Every tie between the two, strongest first. */
  edges: GraphEdge[];
}

export interface StrongestLinks {
  groups: { id: LinkGroup; label: string; links: SystemLink[] }[];
  shown: number;
  /** Systems linked in any way, the weak ones included. */
  systems: number;
  /** Those of them with only a weak tie. */
  weak: number;
}

const score = (e: GraphEdge) => e.strength * EDGE_TYPE_WEIGHTS[e.type];

export function strongestLinks(edges: readonly GraphEdge[], n: number): StrongestLinks {
  const bySystem = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    // A disputed figure of the system itself, or a post, is no other system.
    if (!GROUP_OF[e.type] && !WEAK.has(e.type)) continue;
    bySystem.set(e.targetId, [...(bySystem.get(e.targetId) ?? []), e]);
  }
  const strong: SystemLink[] = [];
  for (const [id, all] of bySystem) {
    const ties = all.sort((a, b) => score(b) - score(a));
    const edge = ties.find((e) => GROUP_OF[e.type]);
    if (edge) strong.push({ id, label: edge.targetLabel, edge, edges: ties });
  }
  const firm = (l: SystemLink) => l.edges.filter((e) => GROUP_OF[e.type]).length;
  const top = strong
    .sort(
      (a, b) =>
        score(b.edge) - score(a.edge) || firm(b) - firm(a) || a.label.localeCompare(b.label),
    )
    .slice(0, n);
  return {
    groups: LINK_GROUPS.map((g) => ({
      ...g,
      links: top.filter((l) => GROUP_OF[l.edge.type] === g.id),
    })).filter((g) => g.links.length > 0),
    shown: top.length,
    systems: bySystem.size,
    weak: bySystem.size - strong.length,
  };
}
