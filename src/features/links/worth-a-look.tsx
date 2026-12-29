import { useMemo, useState } from "react";
import { findings, FINDINGS_READ, type Finding } from "@/entities/link-graph/findings";
import type { LinkGraph } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { Btn, EmptyState } from "@/shared/ui/primitives";
import { nodeText } from "./link-text";
import { NodeMark } from "./node-look";

/** Makers named on a row. */
const MAKERS = 2;

/** Parts that turn up where nothing else recorded would lead one to expect them. */
export function WorthALook({
  graph,
  onExplore,
  onCompare,
}: {
  graph: LinkGraph;
  onExplore: (id: string) => void;
  onCompare: (a: string, b: string) => void;
}) {
  const found = useMemo(() => findings(graph), [graph]);
  if (!found.length)
    return (
      <EmptyState>
        No uncommon part is recorded in two systems of different makers that nothing else connects.
      </EmptyState>
    );
  const { right, read, at } = FINDINGS_READ;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Uncommon parts used by at least two makers, with no recorded relation between their systems.
        Choose two systems to compare them.
      </p>
      <ul className="grid items-start gap-4 lg:grid-cols-2">
        {found.map((f) => (
          <li key={f.node.id} className="min-w-0 rounded-lg border border-border bg-card p-3">
            <Row graph={graph} finding={f} onExplore={onExplore} onCompare={onCompare} />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        A part family is grouped by name, so its models may differ. On {at}, {right} of {read}{" "}
        findings held when read against their posts: too few to say how often one does.
      </p>
    </div>
  );
}

function Row({
  graph,
  finding: { node, systems, also },
  onExplore,
  onCompare,
}: {
  graph: LinkGraph;
  finding: Finding;
  onExplore: (id: string) => void;
  onCompare: (a: string, b: string) => void;
}) {
  const [first, setFirst] = useState<string>();
  const choose = (id: string) => {
    if (first === id) setFirst(undefined);
    else if (first) onCompare(first, id);
    else setFirst(id);
  };
  return (
    <>
      <div className="flex min-w-0 items-start gap-2.5">
        <NodeMark type={node.type} className="size-8" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold [overflow-wrap:anywhere]">{node.label}</h2>
          <p className="text-xs text-muted-foreground">
            {nodeText(graph, node)}
            {also.map((o) => (
              <span key={o.node.id} className="block">
                {o.node.label}
                {o.systems.length < systems.length
                  ? ` is in ${o.systems.map((s) => s.label).join(", ")}`
                  : " is in the same systems"}
              </span>
            ))}
          </p>
        </div>
        <Btn
          size="sm"
          variant="ghost"
          aria-label={`Explore ${node.label}`}
          onClick={() => onExplore(node.id)}
        >
          Explore
        </Btn>
      </div>
      <ul aria-label={`Systems with ${node.label}`} className="mt-2">
        {systems.map(({ node: s, makers }) => (
          <li key={s.id}>
            <Btn
              variant="quiet"
              aria-pressed={first === s.id}
              onClick={() => choose(s.id)}
              className={cn(
                "h-auto w-full items-center justify-start gap-2 px-2 py-1.5 text-sm font-normal whitespace-normal text-foreground pointer-coarse:min-h-11",
                first === s.id && "bg-selected",
              )}
            >
              <NodeMark type={s.type} className="size-5" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="font-medium">{s.label}</span>{" "}
                <span className="text-xs text-muted-foreground">
                  {makers
                    .slice(0, MAKERS)
                    .map((m) => m.label)
                    .join(", ")}
                  {makers.length > MAKERS && ` +${makers.length - MAKERS}`}
                </span>
              </span>
            </Btn>
          </li>
        ))}
      </ul>
    </>
  );
}
