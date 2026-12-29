import { otherEnd, type LinkEdge, type LinkGraph, type LinkNodeType } from "./types";

export interface LinkFilter {
  /** Node types let through; unset: all. */
  types?: ReadonlySet<LinkNodeType> | undefined;
  quotedOnly?: boolean | undefined;
}

export interface LinkStep {
  edge: LinkEdge;
  /** The node it leads to. */
  to: string;
}

/**
 * The links at a node that a filter lets through. For what searches the whole graph: it knows no
 * cap and no folded family. The ends asked about are named in `always`, whatever their type.
 */
export function stepsFrom(
  graph: LinkGraph,
  { types, quotedOnly }: LinkFilter,
  always: ReadonlySet<string>,
): (id: string) => LinkStep[] {
  const passes = (id: string) => !types || always.has(id) || types.has(graph.nodes.get(id)!.type);
  return (id) =>
    (graph.at.get(id) ?? []).flatMap((edge) => {
      const to = otherEnd(edge, id);
      return (!quotedOnly || edge.basis === "quoted") && passes(to) ? [{ edge, to }] : [];
    });
}
