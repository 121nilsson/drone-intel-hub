import { useEffect, useMemo, useState } from "react";
import { linkGraphIfBuilt, linkGraphOf } from "@/entities/link-graph/cached";
import type { SystemNames } from "@/entities/drone/system-label";
import { findings, type Finding } from "@/entities/link-graph/findings";
import type { LinkGraph, LinkNode } from "@/entities/link-graph/types";
import {
  useAttached,
  useDrones,
  useProcurementList,
  useSystemNames,
} from "@/shared/infra/use-services";

/** How long the build may hold the page at a time. */
const SLICE_MS = 25;

/** The link graph as the page draws it, and as it was built: on the systems' own names. */
export interface ShownGraph extends LinkGraph {
  stored: LinkGraph;
}

const shownLast = new WeakMap<LinkGraph, ShownGraph>();

/**
 * The graph with each system under the name it is shown by. The same object while those are the same:
 * the store is read again every other minute, and a new graph would be laid out again for nothing.
 */
export function withShownNames(graph: LinkGraph, names: SystemNames): ShownGraph {
  const nodes = new Map(graph.nodes);
  for (const n of graph.nodes.values()) {
    if (n.type !== "system" || !n.refId) continue;
    const label = names.of({ id: n.refId, name: n.label });
    if (label !== n.label) nodes.set(n.id, { ...n, label, aliases: [n.label, ...n.aliases] });
  }
  const last = shownLast.get(graph);
  if (last && [...nodes].every(([id, n]) => last.nodes.get(id)?.label === n.label)) return last;
  const shown = { ...graph, nodes, stored: graph };
  shownLast.set(graph, shown);
  return shown;
}

/** What the stored names give, under the names shown: a computed name decides nothing. */
export function shownFindings(graph: ShownGraph): Finding[] {
  const shown = (n: LinkNode) => graph.nodes.get(n.id) ?? n;
  return findings(graph.stored).map((f) => ({
    ...f,
    systems: f.systems
      .map((s) => ({ ...s, node: shown(s.node) }))
      .sort((a, b) => a.node.label.localeCompare(b.node.label)),
    also: f.also.map((o) => ({ ...o, systems: o.systems.map(shown) })),
  }));
}

/**
 * The link graph of what the store holds; undefined until the store has attached and the graph is
 * built. After a reload the last one is shown until the new one is done.
 */
export function useLinkGraph(): ShownGraph | undefined {
  const attached = useAttached();
  const drones = useDrones();
  const deals = useProcurementList();
  const [graph, setGraph] = useState(() =>
    attached ? linkGraphIfBuilt(drones, deals) : undefined,
  );
  useEffect(() => {
    if (!attached) return;
    const step = linkGraphOf(drones, deals);
    let wait: ReturnType<typeof setTimeout>;
    const work = () => {
      const built = step(SLICE_MS);
      if (built) setGraph(built);
      else wait = setTimeout(work);
    };
    wait = setTimeout(work);
    return () => clearTimeout(wait);
  }, [attached, drones, deals]);
  const names = useSystemNames();
  const shown = useMemo(() => graph && withShownNames(graph, names), [graph, names]);
  return attached ? shown : undefined;
}
