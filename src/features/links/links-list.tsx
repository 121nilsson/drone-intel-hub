import { useMemo } from "react";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import { otherEnd, type LinkGraph, type LinkNode } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { Btn, EmptyNote } from "@/shared/ui/primitives";
import { short } from "./graph-labels";
import { basisText, foldedNames, inOrder, kindFrom, nodeText, quotedIn } from "./link-text";
import { LineMark, NodeMark } from "./node-look";

/** A node's links under how each is linked, which is then said once and not on every row. */
export function LinkRows({
  graph,
  links,
  from,
  chosen,
  onEdge,
  label,
}: {
  graph: LinkGraph;
  links: readonly DrawnEdge[];
  from: string;
  chosen?: string | undefined;
  onEdge: (id: string, from: string) => void;
  label: string;
}) {
  const groups = new Map<string, DrawnEdge[]>();
  for (const e of links)
    groups.set(kindFrom(e, from), [...(groups.get(kindFrom(e, from)) ?? []), e]);
  return (
    <ul aria-label={label} className="space-y-2">
      {[...groups].map(([kind, own]) => (
        <li key={kind}>
          <p aria-hidden className="px-2 text-xs text-muted-foreground first-letter:uppercase">
            {kind}
          </p>
          <ul aria-label={kind}>
            {own.map((e) => (
              <li key={e.id}>
                <LinkRow
                  graph={graph}
                  edge={e}
                  from={from}
                  chosen={e.id === chosen}
                  onEdge={onEdge}
                />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** A link from one of its ends: what is there, and what it rests on. */
function LinkRow({
  graph,
  edge,
  from,
  chosen,
  onEdge,
}: {
  graph: LinkGraph;
  edge: DrawnEdge;
  from: string;
  chosen: boolean;
  onEdge: (id: string, from: string) => void;
}) {
  const parts = foldedNames(graph, edge);
  const other = graph.nodes.get(otherEnd(edge, from))!;
  return (
    <Btn
      variant="quiet"
      aria-pressed={chosen}
      title={basisText(edge)}
      onClick={() => onEdge(edge.id, from)}
      className={cn(
        "h-auto w-full items-center justify-start gap-2 px-2 py-1.5 text-sm font-normal whitespace-normal text-foreground pointer-coarse:min-h-11",
        chosen && "bg-selected",
      )}
    >
      <NodeMark type={other.type} className="size-5" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="font-medium">{other.label}</span>
        {parts.length > 0 && (
          <span className="block text-xs text-muted-foreground">{short(parts.join(", "), 70)}</span>
        )}
      </span>
      <LineMark basis={edge.basis} thick={quotedIn(edge) > 1} />
      <span className="sr-only">, {basisText(edge)}</span>
    </Btn>
  );
}

/** What the drawing shows, as text: every link once, under the first of its ends. */
export function LinksList({
  graph,
  nodes,
  edges,
  selected,
  edge: chosen,
  onNode,
  onEdge,
}: {
  graph: LinkGraph;
  nodes: readonly LinkNode[];
  edges: readonly DrawnEdge[];
  selected: string;
  edge?: string | undefined;
  onNode: (id: string) => void;
  onEdge: (id: string, from: string) => void;
}) {
  const sections = useMemo(() => {
    const listed = new Set<string>();
    return nodes.flatMap((node) => {
      const own = edges.filter(
        (e) => !listed.has(e.id) && (e.from === node.id || e.to === node.id),
      );
      for (const e of own) listed.add(e.id);
      return own.length ? [{ node, own: inOrder(graph, own, node.id) }] : [];
    });
  }, [graph, nodes, edges]);
  if (!sections.length) return <EmptyNote>No link to show here.</EmptyNote>;
  return (
    <ul aria-label="Links" className="space-y-3">
      {sections.map(({ node, own }) => (
        <li key={node.id} className="min-w-0 rounded-lg border border-border bg-card p-2">
          <Btn
            variant="quiet"
            aria-pressed={selected === node.id && !chosen}
            onClick={() => onNode(node.id)}
            className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-sm font-normal whitespace-normal text-foreground pointer-coarse:min-h-11"
          >
            <NodeMark type={node.type} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-semibold">{node.label}</span>{" "}
              <span className="text-xs text-muted-foreground">{nodeText(graph, node)}</span>
            </span>
          </Btn>
          <LinkRows
            graph={graph}
            links={own}
            from={node.id}
            chosen={chosen}
            onEdge={onEdge}
            label={node.label}
          />
        </li>
      ))}
    </ul>
  );
}
