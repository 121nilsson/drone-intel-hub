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
/**
 * What a drawing opens with at most: two steps out where that is still easy to read, else one, and
 * of a maker of a hundred systems only some, until the reader asks for more.
 */
const OPENING_NODES = 40;

export interface ViewOptions {
  focus: string;
  /** Nodes whose neighbours are shown too; an opened family shows its shared parts. */
  open?: ReadonlySet<string>;
  /** Node types shown; unset: all. The focus is always shown. */
  types?: ReadonlySet<LinkNodeType>;
  quotedOnly?: boolean;
  /** Two steps out from the focus; unset: where that is still easy to read. */
  wide?: boolean;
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

/** One line for links to parts that are drawn as their family: it rests on the name rule. */
export const foldedEdge = (
  from: string,
  kind: LinkEdge["kind"],
  to: string,
  links: LinkEdge[],
): DrawnEdge => ({ id: `${from}|${kind}|${to}`, from, to, kind, basis: "grouped", links });

export interface Neighbourhood {
  nodes: LinkNode[];
  edges: DrawnEdge[];
  /** Every link the filters let through, by node, whether or not its other end is drawn. */
  links: ReadonlyMap<string, readonly DrawnEdge[]>;
  /** Neighbours of a drawn node that the cap or an unopened node left out, by that node. */
  more: Map<string, number>;
  /** Links at the drawn nodes that the filters hide. */
  filtered: number;
}

const familyLink = (e: LinkEdge) => e.kind === "in_part_family";

/** Systems that carry a part. */
const carriers = (graph: LinkGraph, part: string): number =>
  new Set((graph.at.get(part) ?? []).flatMap((e) => (e.kind === "carries" ? [e.from] : []))).size;

/**
 * The family each part is drawn as. An opened family shows only the parts that two systems share: a
 * node of its own says that two have the same one, and one for each system's wording ("Starlink",
 * "Starlink terminal") only stands between the system and the family. What a system's reports call
 * it is on its line. The part that is looked at is always drawn.
 */
function folding(graph: LinkGraph, focus: string, open: ReadonlySet<string>): Map<string, string> {
  const into = new Map<string, string>();
  const own = new Set(
    (graph.at.get(focus) ?? []).filter(familyLink).map((e) => (e.from === focus ? e.to : "")),
  );
  for (const e of graph.edges) {
    if (!familyLink(e) || e.from === focus) continue;
    const opened = open.has(e.to) || own.has(e.to);
    if (!opened || carriers(graph, e.from) < 2) into.set(e.from, e.to);
  }
  return into;
}

interface Folded {
  edges: Map<string, DrawnEdge>;
  /** Links the filters let through, by node. */
  at: Map<string, DrawnEdge[]>;
  hidden: DrawnEdge[];
}

/** The graph as drawn: a folded part's links are its family's, and rest on the name rule. */
function fold(
  graph: LinkGraph,
  focus: string,
  opts: ViewOptions,
  open: ReadonlySet<string>,
): Folded {
  const { types, quotedOnly = false } = opts;
  // Folded, a part's own links are the family's and rest on its name. So nothing is folded where
  // families are not shown, or where only quoted links are: the parts would go with it.
  const folds = !quotedOnly && (!types || types.has("family"));
  const into = folds ? folding(graph, focus, open) : new Map<string, string>();
  const drawnAs = (id: string) => into.get(id) ?? id;
  const shown = (id: string) => id === focus || !types || types.has(graph.nodes.get(id)!.type);

  const edges = new Map<string, DrawnEdge>();
  for (const e of graph.edges) {
    const [from, to] = [drawnAs(e.from), drawnAs(e.to)];
    if (from === to) continue;
    const moved = from !== e.from || to !== e.to;
    const id = moved ? `${from}|${e.kind}|${to}` : e.id;
    const has = edges.get(id);
    if (has) has.links.push(e);
    else edges.set(id, moved ? foldedEdge(from, e.kind, to, [e]) : { ...e, links: [e] });
  }
  const at = new Map<string, DrawnEdge[]>();
  const hidden: DrawnEdge[] = [];
  for (const e of edges.values()) {
    const passes = shown(e.from) && shown(e.to) && (!quotedOnly || e.basis === "quoted");
    if (!passes) hidden.push(e);
    else for (const id of [e.from, e.to]) at.set(id, [...(at.get(id) ?? []), e]);
  }
  return { edges, at, hidden };
}

const neighbours = (at: Folded["at"], id: string) => [
  ...new Set((at.get(id) ?? []).map((e) => otherEnd(e, id))),
];

/** Best supported first, then the least connected: a maker of 60 systems says least of any one. */
function ordered(at: Folded["at"], id: string): string[] {
  const rank = { quoted: 0, recorded: 1, grouped: 2 } as const;
  const best = (n: string) =>
    Math.min(...at.get(n)!.flatMap((e) => (otherEnd(e, n) === id ? [rank[e.basis]] : [])));
  return neighbours(at, id)
    .map((n) => ({ n, basis: best(n), degree: at.get(n)!.length }))
    .sort((a, b) => a.basis - b.basis || a.degree - b.degree || (a.n < b.n ? -1 : 1))
    .map((x) => x.n);
}

/** The first of each type in turn, so that a cut leaves some of each and not deals alone. */
function inTurn(graph: LinkGraph, ids: readonly string[]): string[] {
  const nth = new Map<LinkNodeType, number>();
  return ids
    .map((id) => {
      const { type } = graph.nodes.get(id)!;
      const n = nth.get(type) ?? 0;
      nth.set(type, n + 1);
      return { id, n };
    })
    .sort((a, b) => a.n - b.n)
    .map((x) => x.id);
}

/**
 * Whether a drawing opens two steps out from its focus. Asked once, before anything is opened or
 * filtered: asked again on the way, it would take half the drawing away from under the reader.
 */
export function opensWide(graph: LinkGraph, id: string): boolean {
  const focus = nodeFor(graph, id)?.id;
  if (!focus) return false;
  const { at } = fold(graph, focus, { focus }, new Set());
  const first = [focus, ...neighbours(at, focus)];
  return new Set(first.flatMap((n) => [n, ...neighbours(at, n)])).size <= OPENING_NODES;
}

export function neighbourhood(graph: LinkGraph, opts: ViewOptions): Neighbourhood {
  const { max = MAX_DRAWN } = opts;
  const focus = nodeFor(graph, opts.focus)?.id;
  if (!focus) return { nodes: [], edges: [], links: new Map(), more: new Map(), filtered: 0 };
  const open = new Set([...(opts.open ?? [])].map((id) => nodeFor(graph, id)?.id ?? id));
  const closed = fold(graph, focus, opts, new Set());
  const now = open.size ? fold(graph, focus, opts, open) : closed;

  const drawn = new Set([focus]);
  const expand = (at: Folded["at"], id: string, limit = max) => {
    const all = ordered(at, id);
    for (const n of all.length < limit ? all : inTurn(graph, all)) {
      if (drawn.size >= limit) return;
      drawn.add(n);
    }
  };
  // What is drawn before anything is opened stays drawn. Opened, a family lies a step further out
  // than it did, so reading that graph from the focus would lose it.
  expand(closed.at, focus, Math.min(max, OPENING_NODES));
  if (opts.wide ?? opensWide(graph, focus)) for (const id of [...drawn]) expand(closed.at, id);
  // Opened nodes may lie beyond one another, so go on until no new one is reached.
  const left = new Set(open);
  for (let found = true; found;) {
    found = false;
    for (const id of left)
      if (drawn.has(id)) {
        left.delete(id);
        const isFamily = graph.nodes.get(id)?.type === "family";
        expand(!isFamily && closed.at.has(id) ? closed.at : now.at, id);
        found = true;
      }
  }

  const edges = [...now.edges.values()].filter(
    (e) => drawn.has(e.from) && drawn.has(e.to) && now.at.get(e.from)?.includes(e),
  );
  const more = new Map<string, number>();
  for (const id of drawn) {
    const n = neighbours(now.at, id).filter((x) => !drawn.has(x)).length;
    if (n) more.set(id, n);
  }
  return {
    nodes: [...drawn].map((id) => graph.nodes.get(id)!),
    edges,
    links: now.at,
    more,
    filtered: now.hidden.filter((e) => drawn.has(e.from) || drawn.has(e.to)).length,
  };
}
