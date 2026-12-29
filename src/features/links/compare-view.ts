import type { Common, Shared } from "@/entities/link-graph/common";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import type { LinkPath } from "@/entities/link-graph/path";
import type { LinkEdge, LinkNode } from "@/entities/link-graph/types";
import type { Point } from "@/shared/ui/map/projection";
import type { Places } from "./layout";

/** Shared things drawn; the panel lists them all. */
export const SHARED_DRAWN = 10;

/** Room for a row, and for a step along it. */
const ROW = 68;
const STEP = 170;

const own = (e: LinkEdge): DrawnEdge => ({ ...e, links: [e] });

/** One side's links to a shared thing. To a part family it is the side's parts in it, as one line. */
export function sideOf(s: Shared, end: string, side: "a" | "b"): DrawnEdge[] {
  const links = s[side];
  const first = links[0]!;
  if (first.from === s.node.id || first.to === s.node.id) return links.map(own);
  const [from, to] = first.from === end ? [end, s.node.id] : [s.node.id, end];
  return [
    { id: `${from}|${first.kind}|${to}`, from, to, kind: first.kind, basis: "grouped", links },
  ];
}

export interface Way {
  nodes: LinkNode[];
  edges: DrawnEdge[];
}

/** A path as it is drawn: from one part to another of its family is one stop, the family. */
export function wayOf({ nodes, edges }: LinkPath): Way {
  const way: Way = { nodes: [nodes[0]!], edges: [] };
  for (let i = 0; i < edges.length; i++) {
    const [before, family, after] = [nodes[i]!, nodes[i + 2], nodes[i + 4]];
    if (
      family?.type === "family" &&
      after &&
      nodes[i + 1]!.type === "part" &&
      nodes[i + 3]!.type === "part" &&
      edges[i]!.kind === "carries" &&
      edges[i + 3]!.kind === "carries"
    ) {
      const fold = (from: string, e: LinkEdge): DrawnEdge => ({
        id: `${from}|carries|${family.id}`,
        from,
        to: family.id,
        kind: "carries",
        basis: "grouped",
        links: [e],
      });
      way.nodes.push(family, after);
      way.edges.push(fold(before.id, edges[i]!), fold(after.id, edges[i + 3]!));
      i += 3;
    } else {
      way.nodes.push(nodes[i + 1]!);
      way.edges.push(own(edges[i]!));
    }
  }
  return way;
}

export interface CompareView {
  nodes: LinkNode[];
  edges: DrawnEdge[];
  places: Places;
  /** What it takes to draw every row at full size, within reason. */
  height: number;
  /** The ways that are listed. */
  ways: Way[];
}

/** The two at either side, what they share between them, and under it the longer ways. */
export function compareView(
  a: LinkNode,
  b: LinkNode,
  { direct, shared }: Common,
  paths: readonly LinkPath[],
): CompareView {
  const ways = paths.map(wayOf);
  // Next to something in common, a long way round is noise.
  const near =
    shared.length || direct.length ? ways.filter((w) => w.edges.length <= 3).slice(0, 1) : ways;
  const drawn = shared.slice(0, SHARED_DRAWN);
  const rows = drawn.length + near.length + (direct.length ? 1 : 0);
  const wide = (Math.max(3, ...near.map((w) => w.edges.length)) * STEP) / 2;
  const places = new Map<string, Point>([
    [a.id, [-wide, 0]],
    [b.id, [wide, 0]],
  ]);
  const nodes = [a, b];
  const edges = new Map<string, DrawnEdge>(direct.map((e) => [e.id, own(e)]));
  const height = Math.min(560, Math.max(280, 150 + rows * ROW));
  let row = direct.length ? 1 : 0;
  // A direct line runs through the middle, so what is shared goes above and below it.
  const yOf = (r: number) => {
    if (!direct.length) return (r - (rows - 1) / 2) * ROW;
    return (r % 2 ? 1 : -1) * Math.ceil(r / 2) * ROW;
  };
  for (const s of drawn) {
    places.set(s.node.id, [0, yOf(row++)]);
    nodes.push(s.node);
    for (const e of [...sideOf(s, a.id, "a"), ...sideOf(s, b.id, "b")]) edges.set(e.id, e);
  }
  for (const w of near) {
    const y = yOf(row++);
    for (const [i, n] of w.nodes.entries())
      if (!places.has(n.id)) {
        places.set(n.id, [-wide + (2 * wide * i) / (w.nodes.length - 1), y]);
        nodes.push(n);
      }
    for (const e of w.edges) edges.set(e.id, e);
  }
  return { nodes, edges: [...edges.values()], places, height, ways: near };
}
