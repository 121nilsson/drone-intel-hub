import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { common } from "@/entities/link-graph/common";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import { MAX_STEPS, pathsBetween } from "@/entities/link-graph/path";
import {
  nodeFor,
  wasEarlier,
  type LinkEdge,
  type LinkGraph,
  type LinkNode,
} from "@/entities/link-graph/types";
import { Btn, EmptyState } from "@/shared/ui/primitives";
import { compareView, sideOf, type Way } from "./compare-view";
import { GraphDrawing } from "./graph-drawing";
import { LineKey } from "./line-key";
import { LinkEvidence } from "./link-evidence";
import { kindFrom, nodeText, plural, quotedIn } from "./link-text";
import { nodeTypes, type LinksSearch, type SetLinksUrl } from "./links-state";
import { LineMark, NodeHeading, NodeMark, RowButton } from "./node-look";
import { NodeSearch } from "./node-search";
import { useFocusAfter } from "./use-focus-after";

/** Which of the two had the shared part only earlier, or were parts of the shared system only then. */
const earlierUse = (...sides: [LinkNode, readonly LinkEdge[]][]): string => {
  const were = sides.flatMap(([n, links]) => (wasEarlier(links) ? [n] : []));
  if (!were.length) return "";
  const names = were.map((n) => n.label).join(" and ");
  return `. Earlier use ${were[0]!.type === "system" ? "on" : "of"} ${names}`;
};

/** Two things side by side: what they have in common and how else one leads to the other. */
export function Compare({
  graph,
  url,
  setUrl,
  onExplore,
}: {
  graph: LinkGraph;
  url: LinksSearch;
  setUrl: SetLinksUrl;
  onExplore: (id: string) => void;
}) {
  const a = url.a ? nodeFor(graph, url.a) : undefined;
  const b = url.b ? nodeFor(graph, url.b) : undefined;
  const pick = (side: "a" | "b") => (id: string | undefined) => {
    const { [side]: _, ...rest } = url;
    setUrl(id ? { ...rest, [side]: id } : rest, { push: true });
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Side graph={graph} node={a} asked={url.a} label="First" onPick={pick("a")} />
        <Side graph={graph} node={b} asked={url.b} label="Second" onPick={pick("b")} />
      </div>
      {a && b && a.id !== b.id && (
        <Pair key={`${url.a} ${url.b}`} graph={graph} a={a} b={b} url={url} onExplore={onExplore} />
      )}
      {!(a && b) && (
        <EmptyState>
          {a || b
            ? `Pick another object to see what it has in common with ${(a ?? b)!.label}.`
            : "Pick two objects of any kind to see what they have in common, and how one leads to the other."}
        </EmptyState>
      )}
      {a && b && a.id === b.id && <EmptyState>These are the same. Pick another.</EmptyState>}
    </div>
  );
}

function Side({
  graph,
  node,
  asked,
  label,
  onPick,
}: {
  graph: LinkGraph;
  node: LinkNode | undefined;
  asked: string | undefined;
  label: string;
  onPick: (id: string | undefined) => void;
}) {
  const { ref, ask } = useFocusAfter<HTMLDivElement>(node?.id);
  const pick = (id: string | undefined) => {
    ask();
    onPick(id);
  };
  if (!node)
    return (
      <div ref={ref} tabIndex={-1} className="space-y-1.5 outline-none">
        <NodeSearch
          graph={graph}
          label={`${label} to compare`}
          placeholder={`${label}: a system, part or organisation…`}
          onPick={pick}
        />
        {asked && (
          <p className="text-xs text-muted-foreground">
            Nothing in the catalogue has this address.
          </p>
        )}
      </div>
    );
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="flex outline-none min-w-0 items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2"
    >
      <NodeMark type={node.type} className="size-7" />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold [overflow-wrap:anywhere]">{node.label}</h2>
        <p className="text-xs text-muted-foreground">{nodeText(graph, node)}</p>
      </div>
      <Btn
        size="sm"
        variant="ghost"
        aria-label={`Change ${node.label}`}
        onClick={() => pick(undefined)}
      >
        Change
      </Btn>
    </div>
  );
}

function Pair({
  graph,
  a,
  b,
  url,
  onExplore,
}: {
  graph: LinkGraph;
  a: LinkNode;
  b: LinkNode;
  url: LinksSearch;
  onExplore: (id: string) => void;
}) {
  const [chosen, setChosen] = useState<{ node?: string; edge?: string }>({});
  const { both, view } = useMemo(() => {
    const filter = { types: nodeTypes(url.types), quotedOnly: url.quoted };
    const both = common(graph, a.id, b.id, filter);
    const paths = pathsBetween(graph, a.id, b.id, filter, both);
    return { both, view: compareView(a, b, both, paths) };
  }, [graph, a, b, url.types, url.quoted]);

  const back = useFocusAfter<HTMLElement>(chosen);
  /** From the panel, whose rows go away when one of them is opened. */
  const openRow = (next: { node?: string; edge?: string }) => {
    back.ask();
    setChosen(next);
  };
  const edge = view.edges.find((e) => e.id === chosen.edge);
  // A merge or a better spelling may have moved it since it was chosen.
  const picked = chosen.node && nodeFor(graph, chosen.node)?.id;
  const own = both.shared.find((s) => s.node.id === picked);
  // A filter may have taken it away; the list says what is left.
  const node = own?.node ?? view.nodes.find((n) => n.id === picked);
  const isEnd = node?.id === a.id || node?.id === b.id;
  const nodeEdges = own
    ? [...sideOf(own, a.id, "a"), ...sideOf(own, b.id, "b")]
    : view.edges.filter((e) => !isEnd && (e.from === node?.id || e.to === node?.id));
  const filtered = !!(url.types || url.quoted);
  const none = !both.direct.length && !both.shared.length;
  const nowhere = none && !view.ways.length;

  return (
    <>
      {nowhere ? (
        <EmptyState>
          Nothing recorded connects {a.label} and {b.label} within {MAX_STEPS} steps
          {filtered && " with these filters"}.
        </EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          {/* On a phone the panel says the same in less room. */}
          <div className="hidden min-w-0 space-y-2 md:block">
            <GraphDrawing
              key={JSON.stringify([url.types, url.quoted])}
              kind="network"
              height={view.height}
              nodes={view.nodes}
              edges={view.edges}
              places={view.places}
              focus={a.id}
              strong={b.id}
              selected={node?.id}
              edge={edge?.id}
              onNode={(id) => setChosen({ node: id })}
              onEdge={(id) => setChosen({ edge: id })}
              label={`${a.label} and ${b.label}: ${plural(both.shared.length, "thing")} in common`}
            />
            <LineKey />
          </div>
          <section
            ref={back.ref}
            tabIndex={-1}
            aria-label="What connects them"
            className="min-w-0 scroll-mt-(--app-header-height) space-y-4 rounded-lg border border-border bg-card p-(--panel-pad) outline-none"
          >
            {(edge || node) && (
              <Btn size="sm" variant="quiet" className="-ml-2" onClick={() => openRow({})}>
                <ArrowLeft aria-hidden className="size-3.5" />
                Back to the comparison
              </Btn>
            )}
            {edge ? (
              <LinkEvidence key={edge.id} graph={graph} edge={edge} />
            ) : node ? (
              <NodeEvidence graph={graph} node={node} edges={nodeEdges} onExplore={onExplore} />
            ) : (
              <>
                {both.direct.length > 0 && (
                  <Group title="Linked to each other">
                    {both.direct.map((e) => (
                      <Row
                        key={e.id}
                        mark={<LineMark basis={e.basis} />}
                        label={`${a.label} ${kindFrom(e, a.id)} ${b.label}`}
                        onClick={() => openRow({ edge: e.id })}
                      />
                    ))}
                  </Group>
                )}
                {none && (
                  <p className="text-sm">
                    Nothing in common{filtered && " with these filters"}, but one leads to the
                    other.
                  </p>
                )}
                {both.shared.length > 0 && (
                  <Group title="In common">
                    {both.shared.map((s) => (
                      <Row
                        key={s.node.id}
                        mark={<NodeMark type={s.node.type} className="size-5" />}
                        label={s.node.label}
                        note={
                          (s.node.type === "family"
                            ? nodeText(graph, s.node)
                            : `${nodeText(graph, s.node)}, ${plural(s.links, "link")}`) +
                          earlierUse([a, s.a], [b, s.b])
                        }
                        lines={[...sideOf(s, a.id, "a"), ...sideOf(s, b.id, "b")]}
                        onClick={() => openRow({ node: s.node.id })}
                      />
                    ))}
                  </Group>
                )}
                {view.ways.map((w, i) => (
                  <WayRows key={i} way={w} onEdge={(id) => openRow({ edge: id })} />
                ))}
                <Rest name={a.label} nodes={both.onlyA} />
                <Rest name={b.label} nodes={both.onlyB} />
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="-mx-2">{children}</ul>
    </div>
  );
}

function Row({
  mark,
  label,
  note,
  lines = [],
  onClick,
}: {
  mark: React.ReactNode;
  label: string;
  note?: string;
  lines?: readonly DrawnEdge[];
  onClick: () => void;
}) {
  return (
    <li>
      <RowButton onClick={onClick}>
        {mark}
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="block font-medium">{label}</span>
          {note && <span className="block text-xs text-muted-foreground">{note}</span>}
        </span>
        {lines.length > 0 && (
          <span className="flex flex-col gap-1">
            {lines.map((e) => (
              <LineMark key={e.id} basis={e.basis} thick={quotedIn(e) > 1} />
            ))}
          </span>
        )}
      </RowButton>
    </li>
  );
}

/** A longer way, as the steps one takes along it. */
function WayRows({ way, onEdge }: { way: Way; onEdge: (id: string) => void }) {
  const [start, end] = [way.nodes[0]!, way.nodes.at(-1)!];
  const grouped = way.edges.filter((e) => e.basis === "grouped").length;
  return (
    <Group title={`${start.label} to ${end.label} in ${plural(way.edges.length, "step")}`}>
      {way.edges.map((e, i) => (
        <Row
          key={e.id}
          mark={<LineMark basis={e.basis} thick={quotedIn(e) > 1} />}
          label={`${way.nodes[i]!.label} ${kindFrom(e, way.nodes[i]!.id)} ${way.nodes[i + 1]!.label}`}
          onClick={() => onEdge(e.id)}
        />
      ))}
      {grouped > 0 && (
        <li className="px-2 text-xs text-muted-foreground">
          {plural(grouped, "step")} by part name only: they may carry different models.
        </li>
      )}
    </Group>
  );
}

/** What a shared thing rests on, from both sides. */
function NodeEvidence({
  graph,
  node,
  edges,
  onExplore,
}: {
  graph: LinkGraph;
  node: LinkNode;
  edges: readonly DrawnEdge[];
  onExplore: (id: string) => void;
}) {
  return (
    <div className="space-y-5">
      <NodeHeading as="h3" type={node.type} label={node.label} note={nodeText(graph, node)}>
        <Btn size="sm" variant="ghost" onClick={() => onExplore(node.id)}>
          Explore
        </Btn>
      </NodeHeading>
      {edges.map((e, i) => (
        <LinkEvidence key={e.id} graph={graph} edge={e} above={edges.slice(0, i)} />
      ))}
    </div>
  );
}

function Rest({ name, nodes }: { name: string; nodes: readonly LinkNode[] }) {
  if (!nodes.length) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        Only recorded for {name} ({nodes.length})
      </summary>
      <ul className="mt-2 space-y-1">
        {nodes.map((n) => (
          <li key={n.id} className="flex items-center gap-2 [overflow-wrap:anywhere]">
            <NodeMark type={n.type} className="size-4" />
            {n.label}
          </li>
        ))}
      </ul>
    </details>
  );
}
