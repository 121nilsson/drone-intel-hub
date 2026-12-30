import { phoneticKey } from "@/entities/drone/name-key";
import { fold } from "@/entities/drone/verification-evidence";
import { systemsWith, type LinkGraph, type LinkNode } from "./types";

/** Found at most. */
export const MATCHES = 10;
/** Starting points of each sort. */
const EACH = 6;

/**
 * Nodes by any of their names, the best match first: the name itself, then one that starts with
 * what was typed, then one that holds it. "Ланцет" finds Lancet by sound. A deal has no name of
 * its own, so it comes last.
 */
export function findNodes(graph: LinkGraph, typed: string): LinkNode[] {
  const needle = fold(typed);
  if (!needle) return [];
  const sound = needle.length > 3 ? phoneticKey(needle) : "";
  const found: { node: LinkNode; rank: number; links: number }[] = [];
  for (const node of graph.nodes.values()) {
    const names = [node.label, ...node.aliases].map(fold);
    const rank =
      names[0] === needle
        ? 0
        : names.includes(needle)
          ? 1
          : names.some((n) => n.startsWith(needle))
            ? 2
            : sound && names.some((n) => phoneticKey(n) === sound)
              ? 3
              : names.some((n) => n.includes(needle))
                ? 4
                : 9;
    if (rank < 9)
      found.push({
        node,
        rank: rank + (node.type === "deal" ? 5 : 0),
        links: graph.at.get(node.id)?.length ?? 0,
      });
  }
  return found
    .sort((a, b) => a.rank - b.rank || b.links - a.links || (a.node.id < b.node.id ? -1 : 1))
    .slice(0, MATCHES)
    .map((f) => f.node);
}

/** Somewhere to begin: the part families most systems share, and the best connected makers. */
export function startingPoints(graph: LinkGraph): LinkNode[] {
  const top = (type: LinkNode["type"], size: (n: LinkNode) => number) =>
    [...graph.nodes.values()]
      .filter((n) => n.type === type)
      .map((n) => ({ n, size: size(n) }))
      .sort((a, b) => b.size - a.size || (a.n.id < b.n.id ? -1 : 1))
      .slice(0, EACH)
      .map((x) => x.n);
  return [
    ...top("family", (n) => systemsWith(graph, n.id)),
    ...top("organisation", (n) => graph.at.get(n.id)!.length),
  ];
}
