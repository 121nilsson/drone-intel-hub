import type { Point } from "@/shared/ui/map/projection";

/** A name in the drawing: shown whole or not at all where another name or a node is in its way. */
export interface Label {
  id: string;
  text: string;
  at: Point;
  anchor: "middle" | "start";
}

type Rect = [number, number, number, number];
const CHAR = 6.1;
const LINE = 13;

const rectOf = ({ text, at: [x, y], anchor }: Label): Rect => {
  const w = text.length * CHAR + 4;
  const left = anchor === "middle" ? x - w / 2 : x;
  return [left, y - LINE + 2, left + w, y + 3];
};
const meet = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

export const short = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/**
 * Names cut to one length, still told apart: "Shahed Aviation Industries" and "Shahed Aviation
 * Industries Research" would both be "Shahed Aviation In…", so those keep their ends instead.
 */
export function shortNames(names: readonly string[], max: number): string[] {
  const cut = names.map((n) => short(n, max));
  return cut.map((c, i) => {
    const name = names[i]!;
    const alike = cut.some((other, j) => other === c && names[j] !== name);
    if (!alike || name.length <= max) return c;
    const end = Math.floor((max - 1) / 2);
    return `${name.slice(0, max - 1 - end).trimEnd()}…${name.slice(-end).trimStart()}`;
  });
}

/**
 * The names that fit, the first ones first. Those in `wanted` go before all others and over any
 * node, so they are hidden only by one another: the one the reader points at, then the chosen one,
 * then the focus.
 */
export function fitting(
  labels: readonly Label[],
  nodes: ReadonlyMap<string, Point>,
  wanted: readonly string[],
  /** Half of what a node covers. */
  half: number,
): Label[] {
  const discs = [...nodes].map(([id, [x, y]]) => ({
    id,
    rect: [x - half, y - half, x + half, y + half] as Rect,
  }));
  const first = [...new Set(wanted)].flatMap((id) => labels.filter((l) => l.id === id));
  const taken: Rect[] = [];
  const shown: Label[] = [];
  for (const l of [...first, ...labels.filter((x) => !wanted.includes(x.id))]) {
    const rect = rectOf(l);
    if (taken.some((t) => meet(t, rect))) continue;
    if (!wanted.includes(l.id) && discs.some((d) => d.id !== l.id && meet(d.rect, rect))) continue;
    taken.push(rect);
    shown.push(l);
  }
  return shown;
}
