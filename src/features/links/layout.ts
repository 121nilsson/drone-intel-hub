import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";
import type { LinkNode, LinkNodeType } from "@/entities/link-graph/types";
import type { Box, Point } from "@/shared/ui/map/projection";
import type { NodeGroup } from "./links-state";

/**
 * Where the nodes stand, in pixels at zoom 1 with the focus at 0, 0. Worked out in full before
 * anything is drawn, and the same every time. A node that has a place keeps it: only new ones are
 * placed, around those that stand, so nothing moves under the reader.
 */
export type Places = ReadonlyMap<string, Point>;
export type LayoutKind = "network" | "lanes";

interface Line {
  from: string;
  to: string;
}

/** Room for a node with its name under it. */
const ROOM = { w: 122, h: 54 };
const DISTANCE = 130;
/** How much further a node is moved aside than up or down to get clear of another. */
const ASIDE = 3;
const TICKS = 260;
const SETTLE = 120;
/** Turns new nodes evenly around the one they hang on. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

interface Body extends SimulationNodeDatum {
  id: string;
  fixed: boolean;
}

/** Moves nodes apart whose names would cover one another. One that has its place never yields. */
function separate(bodies: readonly Body[]): boolean {
  let moved = false;
  for (let i = 0; i < bodies.length; i++)
    for (let j = i + 1; j < bodies.length; j++) {
      const [a, b] = [bodies[i]!, bodies[j]!];
      if (a.fixed && b.fixed) continue;
      const [dx, dy] = [b.x! - a.x!, b.y! - a.y!];
      const [ox, oy] = [ROOM.w - Math.abs(dx), ROOM.h - Math.abs(dy)];
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      // Rather aside than up or down: the frame is wider than it is high.
      const axis = ox < oy * ASIDE ? "x" : "y";
      const push = (axis === "x" ? ox : oy) * ((axis === "x" ? dx : dy) < 0 ? -1 : 1);
      const share = a.fixed ? 1 : b.fixed ? 0 : 0.5;
      b[axis]! += push * share;
      a[axis]! -= push * (1 - share);
    }
  return moved;
}

function network(
  kept: Places,
  nodes: readonly string[],
  lines: readonly Line[],
): Map<string, Point> {
  const drawn = new Set(nodes);
  const at = new Map<string, string[]>();
  for (const l of lines)
    for (const [id, other] of [
      [l.from, l.to],
      [l.to, l.from],
    ] as const)
      at.set(id, [...(at.get(id) ?? []), other]);

  const start = new Map<string, Point>(kept);
  nodes.forEach((id, i) => {
    if (start.has(id)) return;
    if (!start.size) return void start.set(id, [0, 0]);
    const parent = start.get(at.get(id)?.find((n) => start.has(n)) ?? nodes[0]!) ?? [0, 0];
    // Outwards, so that what hangs on a node far out does not start among the others.
    const out = Math.hypot(...parent) > 1 ? Math.atan2(parent[1], parent[0]) : undefined;
    const angle = out === undefined ? i * GOLDEN : out + (((i * GOLDEN) % 2) - 1);
    start.set(id, [parent[0] + DISTANCE * Math.cos(angle), parent[1] + DISTANCE * Math.sin(angle)]);
  });

  const first = !kept.size;
  // What a filter hides still holds its place, so nothing new is put on top of it.
  const bodies = [...start].map(([id, [x, y]], i): Body => {
    const fixed = kept.has(id) || (first && i === 0);
    return { id, x, y, fixed, ...(fixed ? { fx: x, fy: y } : {}) };
  });
  const live = bodies.filter((b) => drawn.has(b.id));
  const ends = lines.filter((l) => drawn.has(l.from) && drawn.has(l.to));
  const sim = forceSimulation(live)
    .force(
      "link",
      forceLink<Body, { source: string; target: string }>(
        ends.map((l) => ({ source: l.from, target: l.to })),
      )
        .id((b) => b.id)
        .distance(DISTANCE),
    )
    .force("charge", forceManyBody().strength(-420))
    // Wider than it is high, like the frame.
    .force("x", forceX(0).strength(0.02))
    .force("y", forceY(0).strength(0.12))
    .force("room", () => void separate(bodies))
    .stop();
  for (let i = 0; i < TICKS; i++) sim.tick();
  for (let i = 0; i < SETTLE && separate(bodies); i++);
  return new Map(bodies.map((b) => [b.id, [Math.round(b.x!), Math.round(b.y!)]]));
}

export const LANES: readonly NodeGroup[] = ["deal", "system", "part", "organisation"];
export const LANE_W = 290;
const ROW = 34;
const laneOf = (type: LinkNodeType): NodeGroup => (type === "family" ? "part" : type);
export const laneX = (lane: NodeGroup): number => LANES.indexOf(lane) * LANE_W;

function lanes(
  kept: Places,
  nodes: readonly LinkNode[],
  lines: readonly Line[],
): Map<string, Point> {
  const places = new Map<string, Point>(kept);
  const others = new Map<string, string[]>();
  for (const l of lines) {
    others.set(l.from, [...(others.get(l.from) ?? []), l.to]);
    others.set(l.to, [...(others.get(l.to) ?? []), l.from]);
  }
  /** The height a node's placed neighbours stand at, on average. */
  const level = (n: LinkNode) => {
    const ys = (others.get(n.id) ?? []).flatMap((id) => places.get(id)?.[1] ?? []);
    return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
  };
  const focus = nodes[0];
  if (!focus) return places;
  const home = laneOf(focus.type);
  if (!places.has(focus.id)) places.set(focus.id, [laneX(home), 0]);
  // From the focus outwards, so that each lane is ordered by one that is already placed.
  const order = [...LANES].sort(
    (a, b) =>
      Math.abs(LANES.indexOf(a) - LANES.indexOf(home)) -
      Math.abs(LANES.indexOf(b) - LANES.indexOf(home)),
  );
  for (const lane of order) {
    const x = laneX(lane);
    const fresh = nodes
      .filter((n) => laneOf(n.type) === lane && !places.has(n.id))
      .map((n) => ({ n, y: level(n) }))
      .sort(
        (a, b) =>
          a.y - b.y ||
          (a.n.label < b.n.label ? -1 : a.n.label > b.n.label ? 1 : a.n.id < b.n.id ? -1 : 1),
      );
    const taken = [...places.values()].filter((p) => p[0] === x).map((p) => p[1]);
    // An empty lane is centred on the focus; later ones go under what stands there. The focus has
    // its lane's middle, so the others go on either side of it.
    const alone = !kept.size && lane === home;
    const top = alone
      ? -Math.floor(fresh.length / 2) * ROW
      : taken.length
        ? Math.max(...taken) + ROW
        : -((fresh.length - 1) / 2) * ROW;
    fresh.forEach(({ n }, i) => {
      const y = top + i * ROW;
      places.set(n.id, [x, alone && y >= 0 ? y + ROW : y]);
    });
  }
  return places;
}

/** The places of `nodes` (the focus first), and of everything that had one before. */
export function place(
  kind: LayoutKind,
  kept: Places,
  nodes: readonly LinkNode[],
  lines: readonly Line[],
): Places {
  if (nodes.every((n) => kept.has(n.id))) return kept;
  return kind === "lanes"
    ? lanes(kept, nodes, lines)
    : network(
        kept,
        nodes.map((n) => n.id),
        lines,
      );
}

/** The box around some nodes with room for their names. */
export function boxOf(kind: LayoutKind, places: Places, ids: readonly string[]): Box {
  const at = ids.flatMap((id) => (places.has(id) ? [places.get(id)!] : []));
  if (!at.length) return [-1, -1, 1, 1];
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  // Room for a name to the right of the last lane.
  const [left, right] = kind === "lanes" ? [40, LANE_W - 40] : [60, 60];
  return [
    Math.min(...xs) - left,
    Math.min(...ys) - (kind === "lanes" ? 44 : 24),
    Math.max(...xs) + right,
    Math.max(...ys) + 34,
  ];
}
