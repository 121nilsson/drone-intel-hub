import { Maximize, Minus, Plus } from "lucide-react";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { DrawnEdge } from "@/entities/link-graph/neighbourhood";
import { otherEnd, type LinkNode } from "@/entities/link-graph/types";
import { cn } from "@/lib/utils";
import { inView, type Extent, type Point } from "@/shared/ui/map/projection";
import { useMapView } from "@/shared/ui/map/use-map-view";
import { Btn } from "@/shared/ui/primitives";
import { fitting, shortNames, type Label } from "./graph-labels";
import { boxOf, LANE_W, LANES, laneX, type LayoutKind, type Places } from "./layout";
import { kindFrom, plural, quotedIn } from "./link-text";
import { GROUP_LABEL } from "./links-state";
import { LINE_LOOK, LINE_W, NODE_R } from "./look";
import { NodeShape } from "./node-look";

const MAX_K = 3;
/** The nearest a fit goes: a drawing of three nodes is not blown up to fill the frame. */
const FIT_K = 1.4;
const NAMES_ON_LINES = 14;
/** Lines of one kind that are named; more of them read as a pattern. */
const SAME_NAME = 3;
/**
 * The least zoom a drawing opens at. One too large for it opens around the focus, or no name would
 * fit; the rest is a drag or a button away.
 */
const READABLE_K: Record<LayoutKind, number> = { network: 0.85, lanes: 0.5 };
/** Marks shrink with the drawing down to this, or a whole maker's systems are one blob. */
const MARK_MIN = 0.55;
const HINTS = {
  wheel: "Hold Ctrl or ⌘ and scroll to zoom",
  touch: "Use two fingers to move the drawing",
};

export interface DrawingProps {
  kind: LayoutKind;
  /** The focus first. */
  nodes: readonly LinkNode[];
  edges: readonly DrawnEdge[];
  places: Places;
  /** Neighbours not drawn, by node, and what brings them in; unset: all there is is drawn. */
  more?: ReadonlyMap<string, number>;
  focus: string;
  /** A second one that is marked as the focus is. */
  strong?: string | undefined;
  /** The node the panel is about; none: every line is as plain as the next. */
  selected?: string | undefined;
  edge?: string | undefined;
  onNode: (id: string) => void;
  onEdge: (id: string) => void;
  onExpand?: (id: string) => void;
  label: string;
  /** In pixels, for a drawing that is all in view; unset: as tall as the screen allows. */
  height?: number;
}

/** Mounted anew for another focus or layout; what is added to the one shown moves nothing. */
export function GraphDrawing(props: DrawingProps) {
  const { kind, nodes, edges, places, more, focus, selected, edge, onNode, onEdge, onExpand } =
    props;
  const frame = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const all = useMemo(
    () =>
      boxOf(
        kind,
        places,
        nodes.map((n) => n.id),
      ),
    [kind, places, nodes],
  );
  /** All that has a place, drawn now or not: what is filtered out must not change the limits. */
  const placed = useMemo(() => boxOf(kind, places, [...places.keys()]), [kind, places]);
  /** What it opened on: a node added later must not move the view. */
  const [opening] = useState(() => ({
    box: all,
    readable: {
      k: props.height ? 0 : READABLE_K[kind],
      at: places.get(focus) ?? ([0, 0] as Point),
    },
  }));
  const extent = useMemo(
    (): Extent => ({
      box: placed,
      minK: ({ w, h }) =>
        Math.min(1, w / (placed[2] - placed[0]), h / (placed[3] - placed[1])) * 0.8,
      maxK: MAX_K,
      covers: false,
    }),
    [placed],
  );
  const { view, size, now, hint, zoomIn, zoomOut, showAll, centre, handlers } = useMapView(
    frame,
    opening.box,
    all,
    { extent, fitK: FIT_K, readable: opening.readable, still: true },
  );
  const [pointed, setPointed] = useState<string>();
  const [stop, setStop] = useState<string>();
  const elements = useRef(new Map<string, SVGGElement>());

  /** On screen as if the corner of the view were 0, 0: the group around it is what moves. */
  const at = useMemo(() => {
    const scaled = new Map<string, Point>();
    for (const n of nodes) {
      const p = places.get(n.id);
      if (p) scaled.set(n.id, [p[0] * view.k, p[1] * view.k]);
    }
    return scaled;
  }, [nodes, places, view.k]);
  const drawn = nodes.filter((n) => at.has(n.id));
  const lines = useMemo(() => curves(kind, edges, at), [kind, edges, at]);

  const mark = Math.min(1, Math.max(MARK_MIN, view.k));
  const active = (pointed && at.has(pointed) ? pointed : selected) ?? "";
  const near = lines.filter((l) => l.edge.from === active || l.edge.to === active).length;
  const names = useMemo(() => {
    const wanted = [active, selected ?? "", focus];
    const widest = kind === "lanes" ? Math.max(8, Math.floor((LANE_W * view.k - 40) / 6.1)) : 20;
    const degree = new Map<string, number>();
    for (const e of edges)
      for (const id of [e.from, e.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const cut = shortNames(
      nodes.map((n) => n.label),
      widest,
    );
    const nameOf = new Map(nodes.map((n, i) => [n.id, cut[i]!]));
    const ofNodes = [...drawnFirst(nodes, degree)].flatMap((n): Label[] => {
      const p = at.get(n.id);
      if (!p) return [];
      const text = n.id === pointed ? n.label : nameOf.get(n.id)!;
      const under = 14 + (n.type === "family" ? 22 : 15) * mark;
      return kind === "lanes"
        ? [{ id: n.id, text, at: [p[0] + NODE_R * mark + 8, p[1] + 4], anchor: "start" }]
        : [{ id: n.id, text, at: [p[0], p[1] + under], anchor: "middle" }];
    });
    const own = lines.filter((l) => l.edge.from === active || l.edge.to === active);
    // From the chosen node outwards, so that a name reads the way its line is followed.
    const same = new Map<string, number>();
    for (const l of own) {
      const said = kindFrom(l.edge, active);
      same.set(said, (same.get(said) ?? 0) + 1);
    }
    // The same words on every line say nothing: the panel has them once, over all of them.
    const telling = own.filter((l) => same.get(kindFrom(l.edge, active))! <= SAME_NAME);
    const ofLines =
      kind === "network" && own.length <= NAMES_ON_LINES
        ? telling.map((l): Label => ({
            id: l.edge.id,
            text: pointing(
              kindFrom(l.edge, active),
              at.get(active),
              at.get(otherEnd(l.edge, active)),
            ),
            at: [l.mid[0], l.mid[1] + 4],
            anchor: "middle",
          }))
        : [];
    const lineIds = new Set(ofLines.map((l) => l.id));
    return fitting([...ofNodes, ...ofLines], at, wanted, NODE_R * mark).map((l) => ({
      ...l,
      line: lineIds.has(l.id),
    }));
  }, [nodes, edges, lines, at, kind, view.k, mark, focus, selected, active, pointed]);

  const onScreen = (id: string | undefined) =>
    !!id && places.has(id) && at.has(id) && inView(view, places.get(id)!, size, 0);
  const tabStop = onScreen(stop)
    ? stop
    : onScreen(selected)
      ? selected
      : (drawn.find((n) => onScreen(n.id)) ?? drawn[0])?.id;
  const outside = drawn.filter((n) => !onScreen(n.id)).length;

  const step = useCallback(
    (e: KeyboardEvent, id: string) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onNode(id);
      } else if (by) {
        e.preventDefault();
        const i = drawn.findIndex((n) => n.id === id);
        const next = drawn[(i + by + drawn.length) % drawn.length]!.id;
        // The browser would scroll the page to a node that lies outside the frame.
        elements.current.get(next)?.focus({ preventScroll: true });
        const p = places.get(next)!;
        if (!inView(now.current.view, p, now.current.size, 30)) centre(p);
      }
    },
    [drawn, onNode, places, now, centre],
  );
  const click = (act: () => void) => (e: MouseEvent) => {
    e.stopPropagation();
    act();
  };

  return (
    <div
      className={cn(
        "relative isolate overflow-hidden rounded-lg border border-border bg-background",
        !props.height && "h-[min(72vh,680px)] min-h-[420px]",
      )}
      style={props.height ? { height: props.height } : undefined}
    >
      <div
        ref={frame}
        role="group"
        aria-label={props.label}
        aria-describedby={helpId}
        // The drawing takes keys once it has focus: arrows move it, + and - zoom.
        tabIndex={0}
        className="size-full cursor-grab touch-pan-y select-none focus-visible:-outline-offset-2 active:cursor-grabbing"
        {...handlers}
      >
        <p id={helpId} className="sr-only">
          Arrow keys move the drawing, plus and minus zoom, 0 shows all of it. Tab goes to the
          objects and the arrows step between them. The same links are also listed as text.
        </p>
        <svg width="100%" height="100%" className="block">
          <g data-testid="links-view" transform={`translate(${view.x} ${view.y})`}>
            {lines.map((l) => {
              const chosen = l.edge.id === edge;
              const own = l.edge.from === active || l.edge.to === active;
              return (
                // The same links are buttons in the panel, so the lines are for the pointer only.
                <g
                  key={l.edge.id}
                  aria-hidden
                  data-edge={l.edge.id}
                  data-basis={l.edge.basis}
                  className={cn(
                    "cursor-pointer",
                    chosen
                      ? "text-primary"
                      : !active
                        ? "text-foreground/60"
                        : !own
                          ? "text-foreground/30"
                          : near > NAMES_ON_LINES * 2
                            ? "text-foreground/50"
                            : "text-foreground/80",
                  )}
                  onClick={click(() => onEdge(l.edge.id))}
                >
                  <path d={l.d} fill="none" stroke="transparent" strokeWidth={14} />
                  <path
                    d={l.d}
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth={
                      (quotedIn(l.edge) > 1 ? LINE_W.more : LINE_W.one) + (chosen ? 1 : 0)
                    }
                    strokeDasharray={LINE_LOOK[l.edge.basis].dash}
                  />
                </g>
              );
            })}
            {drawn.map((n) => {
              const [x, y] = at.get(n.id)!;
              const hidden = more?.get(n.id);
              return (
                <g
                  key={n.id}
                  ref={(el) => {
                    if (el) elements.current.set(n.id, el);
                    else elements.current.delete(n.id);
                  }}
                  role="button"
                  aria-label={`${n.label}, ${n.type === "family" ? "part family" : n.type}${hidden ? `, ${hidden} more not drawn` : ""}`}
                  aria-pressed={n.id === selected}
                  tabIndex={n.id === tabStop ? 0 : -1}
                  data-node={n.id}
                  transform={`translate(${x} ${y}) scale(${mark})`}
                  className="group/node cursor-pointer outline-none"
                  onClick={click(() => onNode(n.id))}
                  onPointerEnter={() => setPointed(n.id)}
                  onPointerLeave={() => setPointed(undefined)}
                  onKeyDown={(e) => step(e, n.id)}
                  onFocus={() => {
                    setStop(n.id);
                    setPointed(n.id);
                  }}
                  onBlur={() => setPointed(undefined)}
                >
                  <circle
                    r={n.type === "family" ? 29 : 23}
                    className="fill-transparent stroke-ring opacity-0 group-focus-visible/node:opacity-100 group-aria-pressed/node:opacity-100"
                    strokeWidth={2}
                  />
                  <NodeShape type={n.type} strong={n.id === focus || n.id === props.strong} />
                  {hidden && (
                    <g
                      aria-hidden
                      data-more={n.id}
                      transform={kind === "lanes" ? "translate(-30 0)" : "translate(20 -17)"}
                      onClick={click(() => onExpand?.(n.id))}
                    >
                      <rect
                        x={-12}
                        y={-8}
                        width={24}
                        height={16}
                        rx={8}
                        className="fill-card stroke-input"
                      />
                      <text
                        textAnchor="middle"
                        y={3.5}
                        className="fill-foreground text-[10px] font-medium"
                      >
                        +{hidden}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
            {names.map((l) => (
              <text
                key={l.id}
                aria-hidden
                x={l.at[0]}
                y={l.at[1]}
                textAnchor={l.anchor}
                className={cn(
                  "pointer-events-none stroke-background text-[11px]",
                  l.line ? "fill-muted-foreground italic" : "fill-foreground font-medium",
                )}
                strokeWidth={3.5}
                paintOrder="stroke"
              >
                {l.text}
              </text>
            ))}
          </g>
          {kind === "lanes" && <rect width="100%" height={28} className="fill-background/90" />}
          {kind === "lanes" &&
            LANES.map((lane) => (
              <text
                key={lane}
                x={laneX(lane) * view.k + view.x - NODE_R}
                y={18}
                className="fill-muted-foreground stroke-background text-[11px] font-semibold"
                strokeWidth={4}
                paintOrder="stroke"
              >
                {GROUP_LABEL[lane]}
              </text>
            ))}
        </svg>
      </div>
      {/* The lanes have their headings and the last lane's names at the top right. */}
      <div
        className={cn(
          "absolute right-2 flex flex-col gap-1",
          kind === "lanes" ? "bottom-2" : "top-2",
        )}
      >
        <FrameButton label="Zoom in" onClick={zoomIn}>
          <Plus aria-hidden className="size-4" />
        </FrameButton>
        <FrameButton label="Zoom out" onClick={zoomOut}>
          <Minus aria-hidden className="size-4" />
        </FrameButton>
        <FrameButton label="Fit the drawing" onClick={showAll}>
          <Maximize aria-hidden className="size-4" />
        </FrameButton>
      </div>
      {outside > 0 && (
        <Btn
          variant="ghost"
          size="sm"
          className="absolute bottom-2 left-2 bg-card"
          onClick={showAll}
        >
          {plural(outside, "object")} outside this view
        </Btn>
      )}
      {hint && (
        <p className="pointer-events-none absolute inset-x-0 bottom-9 mx-auto w-fit rounded-md bg-foreground px-2.5 py-1 text-xs text-background">
          {HINTS[hint]}
        </p>
      )}
    </div>
  );
}

function FrameButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Btn
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="size-8 bg-card pointer-coarse:size-10"
    >
      {children}
    </Btn>
  );
}

/** The words on a line with the way they are read: "has the part →". */
function pointing(said: string, from: Point | undefined, to: Point | undefined): string {
  if (!from || !to) return said;
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? `← ${said}` : `${said} →`;
  return dy < 0 ? `${said} ↑` : `${said} ↓`;
}

/** The best connected first: theirs are the names that hold the drawing together. */
const drawnFirst = (nodes: readonly LinkNode[], degree: ReadonlyMap<string, number>) =>
  [...nodes].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));

interface Curve {
  edge: DrawnEdge;
  d: string;
  mid: Point;
}

/** Each line's path. Several between the same two nodes are bent apart, or they would be one. */
function curves(
  kind: LayoutKind,
  edges: readonly DrawnEdge[],
  at: ReadonlyMap<string, Point>,
): Curve[] {
  const pairOf = (e: DrawnEdge) => [e.from, e.to].sort().join(" ");
  const pairs = new Map<string, DrawnEdge[]>();
  for (const e of edges) pairs.set(pairOf(e), [...(pairs.get(pairOf(e)) ?? []), e]);
  return edges.flatMap((edge): Curve[] => {
    const pair = pairs.get(pairOf(edge))!;
    // Bent from the same end whichever way each points, or two of them could land on one side.
    const start = pair[0]!.from;
    const [a, b] = [at.get(start), at.get(otherEnd(edge, start))];
    if (!a || !b) return [];
    const bend = (pair.indexOf(edge) - (pair.length - 1) / 2) * 26;
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (kind === "lanes" && Math.abs(a[0] - b[0]) < 1) {
      // Within a lane the names stand to the right, so the line goes round on the left.
      const x = a[0] - 24 - Math.min(60, Math.abs(a[1] - b[1]) * 0.2) - bend;
      return [
        { edge, d: `M${a[0]} ${a[1]}C${x} ${a[1]} ${x} ${b[1]} ${b[0]} ${b[1]}`, mid: [x, mid[1]] },
      ];
    }
    if (kind === "lanes")
      return [
        {
          edge,
          d: `M${a[0]} ${a[1]}C${mid[0]} ${a[1] + bend} ${mid[0]} ${b[1] + bend} ${b[0]} ${b[1]}`,
          mid,
        },
      ];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const off: Point = [(-(b[1] - a[1]) / length) * bend, ((b[0] - a[0]) / length) * bend];
    return [
      {
        edge,
        d: bend
          ? `M${a[0]} ${a[1]}Q${mid[0] + 2 * off[0]} ${mid[1] + 2 * off[1]} ${b[0]} ${b[1]}`
          : `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`,
        mid: [mid[0] + off[0], mid[1] + off[1]],
      },
    ];
  });
}
