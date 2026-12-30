import { Shuffle } from "lucide-react";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { Drone } from "@/entities/drone/types";
import { MAX_DRAWN, neighbourhood, opensWide } from "@/entities/link-graph/neighbourhood";
import { nodeFor, otherEnd, type LinkGraph, type LinkNode } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, Segmented } from "@/shared/ui/primitives";
import { GraphDrawing } from "./graph-drawing";
import { place, type LayoutKind, type Places } from "./layout";
import { inOrder, nodeText, plural } from "./link-text";
import { LinkFilters } from "./link-filters";
import { LinksList } from "./links-list";
import { LinksPanel } from "./links-panel";
import {
  nodeTypes,
  withOpen,
  type LinksSearch,
  type LinksView,
  type SetLinksUrl,
} from "./links-state";
import { LineKey } from "./line-key";
import { NodeMark } from "./node-look";

/** Too narrow for the drawing and the panel side by side (Tailwind `lg`). */
const NARROW = "(max-width: 1023px)";
/** A phone: names in a drawing this small cover one another, so the list is shown first. */
const PHONE = "(max-width: 767px)";
const useMedia = (media: string) =>
  useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(media);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(media).matches,
    () => false,
  );

const VIEWS: readonly { value: LinksView; label: string }[] = [
  { value: "network", label: "Network" },
  { value: "lanes", label: "Lanes" },
  { value: "list", label: "List" },
];

/** The places so far, each under the id its node has now. */
function stillAt(graph: LinkGraph, places: Places = new Map()): Places {
  if ([...places.keys()].every((id) => graph.nodes.has(id))) return places;
  const now = new Map(places);
  for (const [id, at] of places) {
    const to = nodeFor(graph, id)?.id;
    if (to && !now.has(to)) now.set(to, at);
  }
  return now;
}

export function Explore({
  graph,
  drones,
  focus,
  url,
  setUrl,
  onFocus,
  onCompare,
}: {
  graph: LinkGraph;
  drones: readonly Drone[];
  focus: LinkNode;
  url: LinksSearch;
  setUrl: SetLinksUrl;
  onFocus: (id: string) => void;
  onCompare: (a: string, b: string | undefined) => void;
}) {
  const narrow = useMedia(NARROW);
  const phone = useMedia(PHONE);
  const view = url.view ?? (phone ? "list" : "network");
  const [chosen, setChosen] = useState<{ node: string; edge?: string }>({ node: focus.id });
  const [isolated, setIsolated] = useState<string>();
  const [sheet, setSheet] = useState(false);
  /** Counts the times the reader had everything placed anew. */
  const [round, setRound] = useState(0);

  const [wide] = useState(() => opensWide(graph, focus.id));
  const open = useMemo(
    () => new Set((url.open ?? []).map((id) => nodeFor(graph, id)?.id ?? id)),
    [graph, url.open],
  );
  const drawnWith = useMemo(() => {
    const types = nodeTypes(url.types);
    return (opened: ReadonlySet<string>) =>
      neighbourhood(graph, {
        focus: focus.id,
        open: opened,
        wide,
        quotedOnly: !!url.quoted,
        ...(types ? { types } : {}),
      });
  }, [graph, focus.id, wide, url.types, url.quoted]);
  const hood = useMemo(() => drawnWith(open), [drawnWith, open]);

  // Everything that was ever drawn keeps its place, so a filter turned off and on moves nothing.
  const kept = useRef<{ round: number; places: Partial<Record<LayoutKind, Places>> }>({
    round,
    places: {},
  });
  const kind: LayoutKind = view === "lanes" ? "lanes" : "network";
  const places = useMemo(() => {
    if (kept.current.round !== round) kept.current = { round, places: {} };
    const before = stillAt(graph, kept.current.places[kind]);
    const next = place(kind, before, hood.nodes, hood.edges);
    kept.current.places[kind] = next;
    return next;
  }, [graph, kind, hood, round]);

  const drawnIds = useMemo(() => new Set(hood.nodes.map((n) => n.id)), [hood]);
  /** What was chosen, if it is drawn: under the id a merge or a better spelling has given it. */
  const drawnNode = (id: string | undefined) => {
    const n = id === undefined ? undefined : nodeFor(graph, id);
    return n && drawnIds.has(n.id) ? n : undefined;
  };
  const node = drawnNode(chosen.node) ?? focus;
  const links = useMemo(
    () => inOrder(graph, hood.links.get(node.id) ?? [], node.id),
    [graph, hood, node.id],
  );
  const edge = links.find((e) => e.id === chosen.edge);
  /**
   * What is drawn only with it opened: added by opening it, or taken away again by collapsing it. Not
   * its links that are left out, since one may be opened already.
   */
  const { opens, collapses } = useMemo(() => {
    const other = drawnWith(
      new Set(open.has(node.id) ? [...open].filter((id) => id !== node.id) : [...open, node.id]),
    );
    const [more, less] = open.has(node.id) ? [hood, other] : [other, hood];
    const already = new Set(less.nodes.map((n) => n.id));
    const lines = new Set(more.edges.map((e) => e.id));
    return {
      opens: more.nodes.filter((n) => !already.has(n.id)),
      // In a full drawing its parts may have found no room, and then their lines are only gone.
      collapses:
        open.has(node.id) &&
        (more.nodes.some((n) => !already.has(n.id)) || less.edges.some((e) => !lines.has(e.id))),
    };
  }, [drawnWith, open, node.id, hood]);

  const alone = drawnNode(isolated)?.id;
  const { nodes, edges } = useMemo(() => {
    if (!alone) return hood;
    const own = hood.edges.filter((e) => e.from === alone || e.to === alone);
    const near = new Set([alone, ...own.map((e) => otherEnd(e, alone))]);
    return { nodes: hood.nodes.filter((n) => near.has(n.id)), edges: own };
  }, [hood, alone]);

  const pick = (next: { node: string; edge?: string }) => {
    setChosen(next);
    setSheet(true);
  };
  const onNode = (id: string) => pick({ node: id });
  /** A line belongs to the chosen object when it ends there, else to the end it starts from. */
  const onEdge = (id: string, from?: string) => {
    const e = hood.edges.find((x) => x.id === id) ?? links.find((x) => x.id === id);
    if (!e) return;
    const own = from ?? (e.to === node.id ? node.id : e.from);
    pick({ node: own, edge: id });
  };
  const full = hood.nodes.length >= MAX_DRAWN;
  const setOpen = (id: string, on: boolean) => {
    // An address may name it by an id it has since moved from.
    const others = (url.open ?? []).filter((x) => nodeFor(graph, x)?.id !== id);
    setUrl(withOpen({ ...url, open: others }, id, on));
  };
  const expand =
    node.type === "family" && opens.every((n) => n.type === "part")
      ? "Show shared parts"
      : `Show ${opens.length} more`;

  if (!graph.at.get(focus.id)?.length)
    return (
      <EmptyState>
        No link is recorded for <span className="font-medium text-foreground">{focus.label}</span>
        {focus.type === "system" && ". Calculated overlaps, if any, are in its dossier"}.
      </EmptyState>
    );

  const panel = (
    <LinksPanel
      graph={graph}
      drones={drones}
      node={node}
      edge={edge}
      links={links}
      listed={
        // In a narrow window the panel covers the list.
        view === "list" && !narrow && node.id === focus.id && !hood.more.has(node.id) && !alone
      }
      actions={{
        isolated: alone === node.id,
        onIsolate: (on) => setIsolated(on ? node.id : undefined),
        onExpand:
          opens.length && !open.has(node.id)
            ? { label: expand, act: () => setOpen(node.id, true) }
            : undefined,
        onCollapse: collapses ? () => setOpen(node.id, false) : undefined,
        onCentre: node.id === focus.id ? undefined : () => onFocus(node.id),
        compare: {
          label: node.id === focus.id ? "Compare" : `Compare with ${focus.label}`,
          act: () => onCompare(focus.id, node.id === focus.id ? undefined : node.id),
        },
        onEdge,
        onNode,
      }}
    />
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* The list opens with it, and the panel says what it is. */}
        <Btn
          variant="quiet"
          onClick={() => onNode(focus.id)}
          className={cn(
            "mr-3 h-auto shrink justify-start gap-2 px-1 text-base font-semibold whitespace-normal text-foreground",
            view === "list" && "hidden",
          )}
        >
          <NodeMark type={focus.type} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{focus.label}</span>
        </Btn>
        <LinkFilters url={url} setUrl={setUrl} filtered={hood.filtered} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Segmented
            label="View"
            value={view}
            // Four lanes do not fit a phone: a link may still lead to them.
            options={phone && view !== "lanes" ? VIEWS.filter((v) => v.value !== "lanes") : VIEWS}
            onChange={(v) => setUrl({ ...url, view: v })}
          />
          {view !== "list" && (
            <Btn
              variant="ghost"
              size="sm"
              onClick={() => setRound((n) => n + 1)}
              title="Place every object anew. Otherwise nothing that is drawn moves by itself."
            >
              <Shuffle aria-hidden className="size-3.5" />
              Rearrange
            </Btn>
          )}
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-2">
          {alone && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Only {graph.nodes.get(alone)!.label} and its own links.
              <Btn variant="link" className="text-xs" onClick={() => setIsolated(undefined)}>
                Show all
              </Btn>
            </p>
          )}
          {view === "list" ? (
            <LinksList
              graph={graph}
              nodes={nodes}
              edges={edges}
              selected={node.id}
              edge={edge?.id}
              onNode={onNode}
              onEdge={onEdge}
            />
          ) : (
            <GraphDrawing
              key={`${kind} ${round}`}
              kind={kind}
              nodes={nodes}
              edges={edges}
              places={places}
              more={hood.more}
              focus={focus.id}
              selected={node.id}
              edge={edge?.id}
              onNode={onNode}
              onEdge={onEdge}
              // Nothing more fits in a full drawing: the panel lists all of them.
              onExpand={(id) => (full || open.has(id) ? onNode(id) : setOpen(id, true))}
              label={`Links around ${focus.label}: ${plural(nodes.length, "object")}, ${plural(edges.length, "link")}`}
            />
          )}
          {full && (
            <p className="text-xs text-muted-foreground">
              The drawing stops at {MAX_DRAWN} objects. The panel lists every link of the chosen
              one.
            </p>
          )}
          <LineKey />
        </div>
        {!narrow && (
          <aside
            aria-label="Chosen object"
            className="sticky top-[calc(var(--app-header-height)+1rem)] max-h-[calc(100dvh-var(--app-header-height)-2rem)] overflow-y-auto rounded-lg border border-border bg-card p-(--panel-pad)"
          >
            {panel}
          </aside>
        )}
      </div>
      {narrow && (
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent side="bottom" className="max-h-[80dvh] bg-card">
            <SheetTitle className="sr-only">{node.label}</SheetTitle>
            <SheetDescription className="sr-only">Its links and what they rest on</SheetDescription>
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
