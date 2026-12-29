import {
  nodeFor,
  otherEnd,
  type LinkBasis,
  type LinkEdge,
  type LinkGraph,
  type LinkNode,
  type LinkNodeType,
} from "./types";

/**
 * What is drawn around one node. Only the drawing is cut here: nodes over the cap, families shown
 * as one, links a filter hides. Nothing that compares or searches reads this; it reads the graph.
 */

/** Nodes drawn at most. Past this a drawing says nothing. */
export const MAX_DRAWN = 80;
/** The view opens two steps out where that is still easy to read, one step where it is not. */
export const OPENING_NODES = 40;

export interface ViewOptions {
  focus: string;
  /** Nodes whose neighbours are shown too; an opened family shows its parts. */
  open?: ReadonlySet<string>;
  /** Node types shown; unset: all. The focus is always shown. */
  types?: ReadonlySet<LinkNodeType>;
  quotedOnly?: boolean;
  max?: number;
}

/** A drawn link: one of the graph's, or several folded into a family's. */
export interface DrawnEdge {
  id: string;
  from: string;
  to: string;
  kind: LinkEdge["kind"];
  basis: LinkBasis;
  /** The graph's own links it stands for. */
  links: LinkEdge[];
}

export interface Neighbourhood {
  nodes: LinkNode[];
  edges: DrawnEdge[];
  /** Neighbours of a drawn node that the cap or an unopened node left out, by that node. */
  more: Map<string, number>;
  /** Links at the drawn nodes that the filters hide. */
  filtered: number;
}

const familyLink = (e: LinkEdge) => e.kind === "in_part_family";

/** The family each part is drawn as, unless it is opened or the part itself is looked at. */
function folding(graph: LinkGraph, focus: string, open: ReadonlySet<string>): Map<string, string> {
  const into = new Map<string, string>();
  const own = new Set(
    (graph.at.get(focus) ?? []).filter(familyLink).map((e) => (e.from === focus ? e.to : "")),
  );
  for (const e of graph.edges)
    if (familyLink(e) && !open.has(e.to) && !own.has(e.to)) into.set(e.from, e.to);
  return into;
}

export function neighbourhood(graph: LinkGraph, opts: ViewOptions): Neighbourhood {
  const { types, quotedOnly = false, max = MAX_DRAWN } = opts;
  const open = new Set([...(opts.open ?? [])].map((id) => graph.moved.get(id) ?? id));
  const focus = nodeFor(graph, opts.focus)?.id;
  if (!focus) return { nodes: [], edges: [], more: new Map(), filtered: 0 };

  // Folded, a part's own links are the family's and rest on its name. So nothing is folded where
  // families are not shown, or where only quoted links are: the parts would go with it.
  const folds = !quotedOnly && (!types || types.has("family"));
  const into = folds ? folding(graph, focus, open) : new Map<string, string>();
  const drawnAs = (id: string) => into.get(id) ?? id;
  const shown = (id: string) => id === focus || !types || types.has(graph.nodes.get(id)!.type);

  // The graph as drawn: a folded part's links are its family's, and rest on the name rule.
  const folded = new Map<string, DrawnEdge>();
  for (const e of graph.edges) {
    const [from, to] = [drawnAs(e.from), drawnAs(e.to)];
    if (from === to) continue;
    const moved = from !== e.from || to !== e.to;
    const id = moved ? `${from}|${e.kind}|${to}` : e.id;
    const has = folded.get(id);
    if (has) has.links.push(e);
    else
      folded.set(id, {
        id,
        from,
        to,
        kind: e.kind,
        basis: moved ? "grouped" : e.basis,
        links: [e],
      });
  }
  const at = new Map<string, DrawnEdge[]>();
  const hidden: DrawnEdge[] = [];
  for (const e of folded.values()) {
    const passes = shown(e.from) && shown(e.to) && (!quotedOnly || e.basis === "quoted");
    if (!passes) hidden.push(e);
    else for (const id of [e.from, e.to]) at.set(id, [...(at.get(id) ?? []), e]);
  }

  const neighbours = (id: string) => [...new Set((at.get(id) ?? []).map((e) => otherEnd(e, id)))];
  // Best supported first, then the least connected: a maker of 60 systems says least of any one.
  const rank = { quoted: 0, recorded: 1, grouped: 2 } as const;
  const best = (id: string, from: string) =>
    Math.min(
      ...at
        .get(id)!
        .filter((e) => otherEnd(e, id) === from)
        .map((e) => rank[e.basis]),
    );
  const ordered = (id: string) =>
    neighbours(id)
      .map((n) => ({ n, basis: best(n, id), degree: at.get(n)!.length }))
      .sort((a, b) => a.basis - b.basis || a.degree - b.degree || (a.n < b.n ? -1 : 1))
      .map((x) => x.n);

  const drawn = new Set([focus]);
  const expand = (id: string) => {
    for (const n of ordered(id)) {
      if (drawn.size >= max) return;
      drawn.add(n);
    }
  };
  expand(focus);
  const first = [...drawn];
  const two = new Set(first.flatMap((id) => [id, ...neighbours(id)]));
  if (two.size <= Math.min(OPENING_NODES, max)) for (const id of first) expand(id);
  // Opened nodes may lie beyond one another, so go on until no new one is reached.
  const left = new Set([...open].map(drawnAs));
  for (let found = true; found;) {
    found = false;
    for (const id of left)
      if (drawn.has(id)) {
        left.delete(id);
        expand(id);
        found = true;
      }
  }

  const edges = [...folded.values()].filter(
    (e) => drawn.has(e.from) && drawn.has(e.to) && at.get(e.from)?.includes(e),
  );
  const more = new Map<string, number>();
  for (const id of drawn) {
    const n = neighbours(id).filter((x) => !drawn.has(x)).length;
    if (n) more.set(id, n);
  }
  return {
    nodes: [...drawn].map((id) => graph.nodes.get(id)!),
    edges,
    more,
    filtered: hidden.filter((e) => drawn.has(e.from) || drawn.has(e.to)).length,
  };
}
