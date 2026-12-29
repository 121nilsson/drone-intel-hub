import { phoneticKey } from "@/entities/drone/name-key";
import type { LinkGraph, LinkNode } from "./types";

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Nodes by any of their names, the best match first: the name itself, then one that starts with
 * what was typed, then one that holds it. "Ланцет" finds Lancet by sound. A deal has no name of
 * its own, so it comes last.
 */
export function findNodes(graph: LinkGraph, typed: string, limit = 10): LinkNode[] {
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
    .slice(0, limit)
    .map((f) => f.node);
}

/** Somewhere to begin: the part families most systems share, and the best connected makers. */
export function startingPoints(graph: LinkGraph, each = 6): LinkNode[] {
  const systemsOf = (n: LinkNode) =>
    new Set(
      (graph.at.get(n.id) ?? []).flatMap((e) =>
        (graph.at.get(e.from) ?? []).filter((x) => x.kind === "carries").map((x) => x.from),
      ),
    ).size;
  const top = (type: LinkNode["type"], size: (n: LinkNode) => number) =>
    [...graph.nodes.values()]
      .filter((n) => n.type === type)
      .map((n) => ({ n, size: size(n) }))
      .sort((a, b) => b.size - a.size || (a.n.id < b.n.id ? -1 : 1))
      .slice(0, each)
      .map((x) => x.n);
  return [...top("family", systemsOf), ...top("organisation", (n) => graph.at.get(n.id)!.length)];
}
