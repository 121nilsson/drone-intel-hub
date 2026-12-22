import { project, type Box, type Point } from "./projection";

/**
 * The outlines the map draws, projected once. geometry.json is about 560 kB and written by
 * scripts/build-gazetteer.mjs, so it is its own chunk and fetched only where a map is shown.
 */

/** A closed ring as a flat list: lon, lat, lon, lat, … */
type Ring = readonly number[];
interface RawShape {
  id: string;
  name: string | null;
  rings: readonly Ring[];
}
export interface RawGeometry {
  countries: readonly RawShape[];
  disputed: readonly Ring[];
  regions: readonly RawShape[];
}

export interface Outline {
  id: string;
  name: string;
  /** An SVG path in world units. */
  d: string;
  box: Box;
  /** The middle of the largest part and how wide that part is, for a label. */
  middle: Point;
  width: number;
}

export interface MapGeometry {
  /** Every country in one path. */
  land: string;
  /** Crimea and Sevastopol. */
  disputed: string;
  regionLines: string;
  countries: readonly Outline[];
  regions: ReadonlyMap<string, Outline>;
}

const n = (v: number) => String(Math.round(v * 1000) / 1000);

interface ProjectedRing {
  d: string;
  box: Box;
  area: number;
  middle: Point;
}

export function projectRing(ring: Ring): ProjectedRing {
  const pts: Point[] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) pts.push(project(ring[i]!, ring[i + 1]!));
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  let area = 0;
  let cx = 0;
  let cy = 0;
  let d = "";
  pts.forEach(([x, y], i) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    const [nx, ny] = pts[(i + 1) % pts.length]!;
    const cross = x * ny - nx * y;
    area += cross;
    cx += (x + nx) * cross;
    cy += (y + ny) * cross;
    d += `${i ? "L" : "M"}${n(x)} ${n(y)}`;
  });
  const middle: Point = area ? [cx / (3 * area), cy / (3 * area)] : [(x0 + x1) / 2, (y0 + y1) / 2];
  return { d: `${d}Z`, box: [x0, y0, x1, y1], area: Math.abs(area / 2), middle };
}

function outline(s: RawShape, name: string): Outline {
  const rings = s.rings.map(projectRing);
  const largest = rings.reduce((a, b) => (b.area > a.area ? b : a));
  return {
    id: s.id,
    name,
    d: rings.map((r) => r.d).join(""),
    box: [
      Math.min(...rings.map((r) => r.box[0])),
      Math.min(...rings.map((r) => r.box[1])),
      Math.max(...rings.map((r) => r.box[2])),
      Math.max(...rings.map((r) => r.box[3])),
    ],
    middle: largest.middle,
    width: largest.box[2] - largest.box[0],
  };
}

const outlines = (shapes: readonly RawShape[]): Outline[] =>
  // Natural Earth has a few slivers with no name; they belong to no region anyone reports.
  shapes.flatMap((s) => (s.name && s.rings.length ? [outline(s, s.name)] : []));

export function readGeometry(raw: RawGeometry): MapGeometry {
  const countries = outlines(raw.countries);
  const regions = outlines(raw.regions);
  return {
    land: countries.map((c) => c.d).join(""),
    disputed: raw.disputed.map((r) => projectRing(r).d).join(""),
    regionLines: regions.map((r) => r.d).join(""),
    countries,
    regions: new Map(regions.map((r) => [r.id, r])),
  };
}

let loading: Promise<MapGeometry> | undefined;

/** The outlines, fetched on first use. A failure is not remembered, so it can be tried again. */
export function loadGeometry(): Promise<MapGeometry> {
  loading ??= import("./geometry.json").then((m) =>
    readGeometry(m.default as unknown as RawGeometry),
  );
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}
