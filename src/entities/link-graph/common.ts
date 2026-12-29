import { stepsFrom, type LinkFilter } from "./filter";
import type { LinkEdge, LinkGraph, LinkNode, LinkNodeType } from "./types";

/** One thing two others are both linked to. */
export interface Shared {
  node: LinkNode;
  /** The links to it from each side; for a part family, the links to that side's parts in it. */
  a: LinkEdge[];
  b: LinkEdge[];
  /** Links it has in all: a maker of sixty systems says little about any two of them. */
  links: number;
}

export interface Common {
  /** Links between the two themselves. */
  direct: LinkEdge[];
  /** What both are linked to, the least common first. A family is not listed for a shared part. */
  shared: Shared[];
  onlyA: LinkNode[];
  onlyB: LinkNode[];
}

type Side = Map<string, LinkEdge[]>;

const ORDER: Record<LinkNodeType, number> = {
  part: 0,
  family: 1,
  system: 2,
  organisation: 3,
  deal: 4,
};

/** What two nodes have in common. It reads the graph, never what is drawn of it. */
export function common(graph: LinkGraph, a: string, b: string, filter: LinkFilter = {}): Common {
  const steps = stepsFrom(graph, filter, new Set([a, b]));
  const near = (id: string): Side => {
    const found: Side = new Map();
    for (const { edge, to } of steps(id)) found.set(to, [...(found.get(to) ?? []), edge]);
    return found;
  };
  /** The families of a side's own parts, each with the links to those parts. */
  const families = (own: Side): Side => {
    const found: Side = new Map();
    for (const [part, edges] of own)
      for (const { edge, to } of steps(part))
        if (edge.kind === "in_part_family" && edge.from === part)
          found.set(to, [...(found.get(to) ?? []), ...edges]);
    return found;
  };
  const [nearA, nearB] = [near(a), near(b)];
  const inBoth = (x: Side, y: Side): Shared[] =>
    [...x].flatMap(([id, edges]) => {
      const others = y.get(id);
      const node = graph.nodes.get(id)!;
      return others && id !== a && id !== b
        ? [{ node, a: edges, b: others, links: graph.at.get(id)!.length }]
        : [];
    });
  const things = inBoth(nearA, nearB);
  const same = new Set(things.map((s) => s.node.id));
  /** Without the parts both carry: two that carry one part share its family by that alone. */
  const apart = (own: Side): Side => new Map([...own].filter(([id]) => !same.has(id)));
  const kin = inBoth(families(apart(nearA)), families(apart(nearB)));
  const shared = [...things, ...kin].sort(
    (x, y) =>
      ORDER[x.node.type] - ORDER[y.node.type] ||
      x.links - y.links ||
      (x.node.id < y.node.id ? -1 : 1),
  );
  // A part whose family both have is on the list already, under the family.
  const listed = new Set([
    ...same,
    ...kin.flatMap((s) => [...s.a, ...s.b].flatMap((e) => [e.from, e.to])),
  ]);
  const only = (own: Side, other: string) =>
    [...own.keys()]
      .filter((id) => id !== other && !listed.has(id))
      .map((id) => graph.nodes.get(id)!)
      .sort((x, y) => ORDER[x.type] - ORDER[y.type] || x.label.localeCompare(y.label));
  return { direct: nearA.get(b) ?? [], shared, onlyA: only(nearA, b), onlyB: only(nearB, a) };
}
