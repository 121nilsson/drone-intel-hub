/**
 * Web Mercator and the view of a map, as plain numbers. The world is a square of WORLD units with
 * its origin in the north-west corner; a view places it on the screen: screen = world * k + (x, y).
 */

export const WORLD = 1000;
/** Where Web Mercator cuts the poles off, so the world is square. */
const MAX_LAT = 85.0511;
const EQUATOR_KM = 40_075;

export type Point = readonly [x: number, y: number];
/** west, north, east, south in world units: y grows southwards, as on the screen. */
export type Box = readonly [x0: number, y0: number, x1: number, y1: number];

export interface MapView {
  k: number;
  x: number;
  y: number;
}
export interface MapSize {
  w: number;
  h: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function project(lon: number, lat: number): Point {
  const phi = (clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180;
  return [
    ((lon + 180) / 360) * WORLD,
    ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * WORLD,
  ];
}

export function unproject([x, y]: Point): { lon: number; lat: number } {
  const n = Math.PI * (1 - (2 * y) / WORLD);
  return { lon: (x / WORLD) * 360 - 180, lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI };
}

/** A distance on the ground in world units at a latitude: Mercator stretches towards the poles. */
export const kmToWorld = (km: number, lat: number): number =>
  ((km / EQUATOR_KM) * WORLD) / Math.cos((clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180);

/** The box around a circle on the ground. */
export function boxAround(lon: number, lat: number, km: number): Box {
  const [x, y] = project(lon, lat);
  const r = kmToWorld(km, lat);
  return [x - r, y - r, x + r, y + r];
}

export const joinBoxes = (boxes: readonly Box[]): Box | undefined =>
  boxes.length
    ? [
        Math.min(...boxes.map((b) => b[0])),
        Math.min(...boxes.map((b) => b[1])),
        Math.max(...boxes.map((b) => b[2])),
        Math.max(...boxes.map((b) => b[3])),
      ]
    : undefined;

/** The closest view the outlines are good for: about 0.2 km to a pixel over Ukraine. */
export const MAX_K = 120;
/** The world always covers the frame. */
export const minK = ({ w, h }: MapSize): number => Math.max(w, h) / WORLD;

/** What a view can show: its box, how near and how far, and whether the box must cover the frame. */
export interface Extent {
  box: Box;
  minK: (size: MapSize) => number;
  maxK: number;
  covers: boolean;
}
export const WORLD_EXTENT: Extent = { box: [0, 0, WORLD, WORLD], minK, maxK: MAX_K, covers: true };

/**
 * Keeps the zoom within its limits and the box over the frame. A drawing smaller than its frame
 * (`covers` false) is kept so that the middle of the frame is somewhere on it.
 */
export function clampView(v: MapView, size: MapSize, extent: Extent = WORLD_EXTENT): MapView {
  const k = clamp(v.k, extent.minK(size), extent.maxK);
  const [x0, y0, x1, y1] = extent.box;
  const [mx, my] = extent.covers ? [0, 0] : [size.w / 2, size.h / 2];
  return {
    k,
    x: clamp(v.x, size.w - mx - x1 * k, mx - x0 * k),
    y: clamp(v.y, size.h - my - y1 * k, my - y0 * k),
  };
}

/** The view that shows a box with room around it, never closer than `maxK`. */
export function fitView(
  box: Box,
  size: MapSize,
  { pad = 32, maxK = 40 } = {},
  extent: Extent = WORLD_EXTENT,
): MapView {
  // A small frame gives the map more of itself than of its margin.
  const room = (length: number) => Math.max(length - 2 * Math.min(pad, length / 6), 1);
  const k = Math.min(
    maxK,
    room(size.w) / Math.max(box[2] - box[0], 1e-6),
    room(size.h) / Math.max(box[3] - box[1], 1e-6),
  );
  return centreOn(
    [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2],
    Math.max(k, extent.minK(size)),
    size,
    extent,
  );
}

/** A zoom at which names can be read, and what to show where not everything fits at it. */
export interface Readable {
  k: number;
  at: Point;
}

/**
 * The fitted view, or, where that would be too small to read, the part around a spot at a zoom
 * that is not. A side that has room for the whole box still shows all of it.
 */
export function readableView(
  fitted: MapView,
  { k, at }: Readable,
  size: MapSize,
  extent: Extent,
): MapView {
  if (fitted.k >= k) return fitted;
  const [x0, y0, x1, y1] = extent.box;
  const along = (length: number, from: number, to: number, spot: number) =>
    (to - from) * k <= length
      ? length / 2 - ((from + to) / 2) * k
      : clamp(length / 2 - spot * k, length - to * k, -from * k);
  return clampView(
    { k, x: along(size.w, x0, x1, at[0]), y: along(size.h, y0, y1, at[1]) },
    size,
    extent,
  );
}

export const centreOn = (
  [x, y]: Point,
  k: number,
  size: MapSize,
  extent: Extent = WORLD_EXTENT,
): MapView => clampView({ k, x: size.w / 2 - x * k, y: size.h / 2 - y * k }, size, extent);

/** Zooms by a factor while the spot under `at` (screen pixels) stays where it is. */
export function zoomAt(
  v: MapView,
  at: Point,
  factor: number,
  size: MapSize,
  extent: Extent = WORLD_EXTENT,
): MapView {
  const k = clamp(v.k * factor, extent.minK(size), extent.maxK);
  const f = k / v.k;
  return clampView({ k, x: at[0] - (at[0] - v.x) * f, y: at[1] - (at[1] - v.y) * f }, size, extent);
}

export const panBy = (
  v: MapView,
  dx: number,
  dy: number,
  size: MapSize,
  extent: Extent = WORLD_EXTENT,
): MapView => clampView({ ...v, x: v.x + dx, y: v.y + dy }, size, extent);

export const toScreen = (v: MapView, [x, y]: Point): Point => [x * v.k + v.x, y * v.k + v.y];

/** Whether a spot is on screen, with a margin so that a mark on the edge does not count. */
export function inView(v: MapView, p: Point, size: MapSize, margin = 12): boolean {
  const [x, y] = toScreen(v, p);
  return x >= margin && y >= margin && x <= size.w - margin && y <= size.h - margin;
}
