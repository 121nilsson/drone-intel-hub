import { isArea, type MapMark } from "./marks";
import type { Box } from "./projection";

/** Where the marks and the counts of the areas stand at a zoom, in pixels. Pure. */

export interface PlacedMark {
  mark: MapMark;
  x: number;
  y: number;
  /** Radius of the dot or the circle, in pixels. */
  r: number;
  /** Where an area's kind and count stand; none while there is no room for them. */
  tag?: { x: number; y: number; w: number };
}

const dotRadius = (n: number) => 5.5 + Math.min(3.5, Math.log2(n) * 1.2);

const overlaps = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const extent = ({ box }: MapMark) => (box[2] - box[0]) * (box[3] - box[1]);

/** The areas in the order to draw them: a district inside a region lies on top of it. */
export const areasOf = (placed: readonly PlacedMark[]): PlacedMark[] =>
  placed.filter((p) => isArea(p.mark)).sort((a, b) => extent(b.mark) - extent(a.mark));

const TAG_H = 18;
const ASIDE = [
  [0, 0],
  [0, 20],
  [0, -20],
  [30, 0],
  [-30, 0],
] as const;

/** The marks in their order, and the boxes the names on the map must keep clear of. */
export function layOut(
  marks: readonly MapMark[],
  k: number,
): { placed: PlacedMark[]; taken: Box[] } {
  const taken: Box[] = [];
  const base = marks.map((mark): PlacedMark => {
    const [x, y] = [mark.at[0] * k, mark.at[1] * k];
    const n = mark.incidents.length;
    if (isArea(mark)) return { mark, x, y, r: mark.radius * k };
    const r = dotRadius(n);
    taken.push([x - r - 2, y - r - 2, x + r + (n > 1 ? 11 : 2), y + r + 2]);
    return { mark, x, y, r };
  });
  // The dots stand where they stand; a region's capital is often in its middle, so counts make way.
  const placed = base.map((p): PlacedMark => {
    if (!isArea(p.mark)) return p;
    const w = 20 + 7 * String(p.mark.incidents.length).length;
    for (const [dx, dy] of ASIDE) {
      const [x, y] = [p.x + dx, p.y + dy];
      const box: Box = [x - w / 2, y - TAG_H / 2, x + w / 2, y + TAG_H / 2];
      if (taken.some((t) => overlaps(t, box))) continue;
      taken.push(box);
      return { ...p, tag: { x, y, w } };
    }
    return p;
  });
  return { placed, taken };
}
