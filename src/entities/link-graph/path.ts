import type { Common } from "./common";
import { stepsFrom, type LinkFilter, type LinkStep } from "./filter";
import { isWeakKind } from "./kinds";
import type { LinkBasis, LinkEdge, LinkGraph, LinkNode } from "./types";

/** Steps a path has at most: past this nearly everything is connected to everything. */
export const MAX_STEPS = 6;
export const MAX_PATHS = 3;

/** One way between two nodes: `nodes` has one more than `edges`, in the order they are walked. */
export interface LinkPath {
  nodes: LinkNode[];
  edges: LinkEdge[];
}

const BASIS_COST: Record<LinkBasis, number> = { quoted: 0, recorded: 0.5, grouped: 1 };

/**
 * What a step costs. One by itself, more where less supports it, and more to pass a node with many
 * links: that two systems are both Lockheed Martin's says less than that they share one antenna.
 */
const stepCost = (graph: LinkGraph, { edge, to }: LinkStep, end: string): number =>
  1 +
  BASIS_COST[edge.basis] +
  (isWeakKind(edge.kind) ? 0.5 : 0) +
  (to === end ? 0 : Math.log2(graph.at.get(to)!.length) / 2);

/** The cheapest path of at most `MAX_STEPS` steps, by each number of steps in turn. */
function cheapest(
  start: string,
  end: string,
  steps: (id: string) => LinkStep[],
  cost: (s: LinkStep) => number,
): LinkStep[] | undefined {
  type Way = { cost: number; step?: LinkStep; before?: Way };
  let reached = new Map<string, Way>([[start, { cost: 0 }]]);
  /** The least any earlier round needed: a longer way there is only of use when it is cheaper. */
  const least = new Map<string, number>([[start, 0]]);
  let best: Way | undefined;
  for (let n = 0; n < MAX_STEPS && reached.size; n++) {
    const next = new Map<string, Way>();
    for (const [id, way] of reached)
      for (const step of steps(id)) {
        const total = way.cost + cost(step);
        if (total >= (least.get(step.to) ?? Infinity) || total >= (best?.cost ?? Infinity))
          continue;
        least.set(step.to, total);
        next.set(step.to, { cost: total, step, before: way });
      }
    best = next.get(end) ?? best;
    next.delete(end);
    reached = next;
  }
  if (!best) return undefined;
  const walked: LinkStep[] = [];
  for (let w: Way | undefined = best; w?.step; w = w.before) walked.unshift(w.step);
  return walked;
}

/**
 * Up to three ways between two nodes, the best first, no two through the same thing and none
 * through what is `known` to connect them already. It searches the whole graph: a folded family and the cap on
 * what is drawn change nothing here. A link is walked either way, "A is made by M" and back to
 * another system of M's.
 */
export function pathsBetween(
  graph: LinkGraph,
  a: string,
  b: string,
  filter: LinkFilter = {},
  known: Pick<Common, "direct" | "shared"> = { direct: [], shared: [] },
): LinkPath[] {
  if (a === b) return [];
  const all = stepsFrom(graph, filter, new Set([a, b]));
  const usedNodes = new Set(known.shared.map((s) => s.node.id));
  const usedEdges = new Set(known.direct.map((e) => e.id));
  const left = (id: string) =>
    all(id).filter((s) => !usedNodes.has(s.to) && !usedEdges.has(s.edge.id));
  const cost = (s: LinkStep) => stepCost(graph, s, b);
  const toPath = (walked: readonly LinkStep[]): LinkPath => ({
    nodes: [a, ...walked.map((s) => s.to)].map((id) => graph.nodes.get(id)!),
    edges: walked.map((s) => s.edge),
  });
  const paths: LinkPath[] = [];
  while (paths.length < MAX_PATHS) {
    const walked = cheapest(a, b, left, cost);
    if (!walked) break;
    paths.push(toPath(walked));
    for (const s of walked) {
      usedEdges.add(s.edge.id);
      if (s.to !== b) usedNodes.add(s.to);
    }
  }
  return paths;
}
