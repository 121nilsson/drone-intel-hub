import { useMemo, useState } from "react";
import { FINDINGS_READ, type Finding } from "@/entities/link-graph/findings";
import type { LinkGraph } from "@/entities/link-graph/types";
import { Btn, EmptyState, Tag } from "@/shared/ui/primitives";
import { EARLIER_USE, nodeText } from "./link-text";
import { shownFindings, type ShownGraph } from "./use-link-graph";
import { NodeHeading, NodeMark, RowButton } from "./node-look";

/** Makers named on a row. */
const MAKERS = 2;

/** Parts that turn up where nothing else recorded would lead one to expect them. */
export function WorthALook({
  graph,
  onExplore,
  onCompare,
}: {
  graph: ShownGraph;
  onExplore: (id: string) => void;
  onCompare: (a: string, b: string) => void;
}) {
  const found = useMemo(() => shownFindings(graph), [graph]);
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
        Uncommon parts found in systems from different makers. Pick two systems to compare them.
      </p>
      <ul className="grid items-start gap-4 lg:grid-cols-2">
        {found.map((f) => (
          <li key={f.node.id} className="min-w-0 rounded-lg border border-border bg-card p-3">
            <Row graph={graph} finding={f} onExplore={onExplore} onCompare={onCompare} />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Systems without a known maker are left out, as are those whose names or recorded relations
        already explain the part. A part family is matched by name, so its models may differ. On{" "}
        {at}, {right} of {read} findings held when read against their posts: too few to say how
        often one does.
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
      <NodeHeading
        type={node.type}
        label={node.label}
        note={
          <>
            {nodeText(graph, node)}
            {also.map((o) => (
              <span key={o.node.id} className="block">
                {o.node.label}
                {o.systems.length < systems.length
                  ? ` was also found in ${o.systems.map((s) => s.label).join(", ")}`
                  : " was also found in the same systems"}
              </span>
            ))}
          </>
        }
      >
        <Btn
          size="sm"
          variant="ghost"
          aria-label={`Explore ${node.label}`}
          onClick={() => onExplore(node.id)}
        >
          Explore
        </Btn>
      </NodeHeading>
      <ul aria-label={`Systems with ${node.label}`} className="mt-2">
        {systems.map(({ node: s, makers, earlier }) => (
          <li key={s.id}>
            <RowButton
              chosen={first === s.id}
              aria-pressed={first === s.id}
              onClick={() => choose(s.id)}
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
              {earlier && <Tag title={EARLIER_USE}>Earlier use</Tag>}
            </RowButton>
          </li>
        ))}
      </ul>
    </>
  );
}
