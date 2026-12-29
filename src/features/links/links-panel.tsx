import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState, type Ref } from "react";
import { organisationIndex, organisationBasis } from "@/entities/drone/organisation-country";
import type { Drone } from "@/entities/drone/types";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import type { LinkGraph, LinkNode } from "@/entities/link-graph/types";
import { buttonClass } from "@/shared/ui/button-class";
import { CountryBadge } from "@/shared/ui/country-badge";
import { Btn, EmptyNote, Segmented } from "@/shared/ui/primitives";
import { LinkEvidence } from "./link-evidence";
import { nodeNote, nodeText } from "./link-text";
import { LinkRows } from "./links-list";
import { NodeMark } from "./node-look";

const ROWS = 30;

export interface PanelActions {
  isolated: boolean;
  onIsolate: (on: boolean) => void;
  /** Unset where there is nothing to open. */
  onExpand?: { label: string; act: () => void } | undefined;
  onCollapse?: (() => void) | undefined;
  onCentre?: (() => void) | undefined;
  compare: { label: string; act: () => void };
  onEdge: (id: string, from: string) => void;
  onNode: (id: string) => void;
}

/** What is chosen: its links, and what the chosen one of them rests on. */
export function LinksPanel({
  graph,
  drones,
  node,
  edge,
  links,
  actions,
}: {
  graph: LinkGraph;
  drones: readonly Drone[];
  node: LinkNode;
  edge: DrawnEdge | undefined;
  /** Its links that the filters let through, drawn or not. */
  links: readonly DrawnEdge[];
  actions: PanelActions;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <div className="space-y-3">
      <Heading ref={heading} graph={graph} drones={drones} node={node} />
      <div className="flex flex-wrap gap-1.5">
        {actions.onExpand && (
          <Btn size="sm" variant="ghost" onClick={actions.onExpand.act}>
            {actions.onExpand.label}
          </Btn>
        )}
        {actions.onCollapse && (
          <Btn size="sm" variant="ghost" onClick={actions.onCollapse}>
            Collapse
          </Btn>
        )}
        <Btn
          size="sm"
          variant="ghost"
          aria-pressed={actions.isolated}
          onClick={() => actions.onIsolate(!actions.isolated)}
        >
          Isolate
        </Btn>
        {actions.onCentre && (
          <Btn size="sm" variant="ghost" onClick={actions.onCentre}>
            Centre here
          </Btn>
        )}
        <Btn size="sm" variant="ghost" onClick={actions.compare.act}>
          {actions.compare.label}
        </Btn>
        {node.type === "system" && (
          <Link
            to="/systems/$id"
            params={{ id: node.refId! }}
            className={buttonClass({ variant: "ghost", size: "sm" })}
          >
            Dossier
          </Link>
        )}
      </div>
      <Segmented
        label="Panel"
        value={edge ? "evidence" : "connections"}
        options={[
          { value: "connections", label: `Connections (${links.length})` },
          { value: "evidence", label: "Evidence" },
        ]}
        onChange={(tab) => {
          if (tab === "connections") actions.onNode(node.id);
          else if (!edge && links[0]) actions.onEdge(links[0].id, node.id);
        }}
      />
      {edge ? (
        <LinkEvidence key={edge.id} graph={graph} edge={edge} />
      ) : (
        <Connections
          key={node.id}
          graph={graph}
          node={node}
          links={links}
          onEdge={(id, from) => {
            actions.onEdge(id, from);
            // The row that had the keyboard's focus goes away with the list.
            heading.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function Heading({
  ref,
  graph,
  drones,
  node,
}: {
  ref: Ref<HTMLHeadingElement>;
  graph: LinkGraph;
  drones: readonly Drone[];
  node: LinkNode;
}) {
  const country = useMemo(() => {
    if (node.type === "system") return { code: drones.find((d) => d.id === node.refId)?.origin };
    if (node.type !== "organisation") return undefined;
    const c = organisationIndex(drones).country(node.id.slice("org:".length));
    return c && { code: c.country, basis: organisationBasis(c) };
  }, [drones, node]);
  const note = nodeNote(node);
  return (
    <div className="space-y-1.5">
      <div className="flex min-w-0 items-start gap-2.5">
        <NodeMark type={node.type} className="size-8" />
        <div className="min-w-0">
          <h2
            ref={ref}
            tabIndex={-1}
            className="font-semibold outline-none [overflow-wrap:anywhere]"
          >
            {node.label}
          </h2>
          <p className="text-xs text-muted-foreground">{nodeText(graph, node)}</p>
        </div>
      </div>
      {country?.code && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <CountryBadge code={country.code} />
          {country.basis}
        </p>
      )}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function Connections({
  graph,
  node,
  links,
  onEdge,
}: {
  graph: LinkGraph;
  node: LinkNode;
  links: readonly DrawnEdge[];
  onEdge: (id: string, from: string) => void;
}) {
  const [rows, setRows] = useState(ROWS);
  if (!links.length) return <EmptyNote>No link recorded, or the filters hide them all.</EmptyNote>;
  return (
    <div className="space-y-2">
      <div className="-mx-2">
        <LinkRows
          graph={graph}
          links={links.slice(0, rows)}
          from={node.id}
          onEdge={onEdge}
          label={`Connections of ${node.label}`}
        />
      </div>
      {links.length > rows && (
        <Btn size="sm" variant="ghost" onClick={() => setRows((n) => n + ROWS)}>
          Show more ({links.length - rows} remaining)
        </Btn>
      )}
    </div>
  );
}
