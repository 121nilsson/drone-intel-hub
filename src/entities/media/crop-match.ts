/**
 * Whether two pictures are one photograph in different crops. The perceptual hash lays one grid
 * over the whole picture, so a wide crop and a square crop of one photo have unrelated hashes; this
 * slides one picture over the other at several scales and compares what overlaps.
 *
 * Measured on the stored pictures of 2026-12-25: among 25,266 pairs on one system's page the hash
 * found 64 and this about 145 more; of 30,000 random pairs that share no system it matched two. Of
 * 47 new matches looked at, about three were wrong, one of them two daily report cards on one
 * template, which is why `copiesOf` in gallery.ts leaves cards and tables to the hash.
 *
 * Brightness alone is not enough: any two photos of a horizon under a bright sky line up. `detail`
 * is the same comparison with the smooth part taken away, and it is what tells those apart.
 * Not found: a mirrored or rotated copy, and a crop under about half the width. Pure.
 */

/** Pairs compared by another version are compared again. Bump it when a limit or the method changes. */
export const CROP_MATCH_VERSION = "crop-1";

export const SAME_SCORE = 0.85;
export const SAME_DETAIL = 0.5;
export const SAME_COVER = 0.5;

/** Grey pixels, row by row, 0 to 255. */
export interface Grey {
  w: number;
  h: number;
  d: Float32Array;
}

export interface CropMatch {
  /** Correlation of the overlap, -1 to 1. */
  score: number;
  /** The same with only the fine structure left. */
  detail: number;
  /** How much of the smaller picture lies on the other, 0 to 1. */
  cover: number;
}

/** Long side of the picture searched in, and of the one the match is refined and scored on. */
const COARSE = 40;
const FINE = 96;
/** How large one picture may be drawn against the other. Both directions are tried. */
const SCALES = [1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6, 0.54, 0.49];
/** The middle part of a picture that is searched for: its edges may lie outside the other's crop. */
const PATCH = 0.7;
/** A best position worse than this is not worth refining. */
const COARSE_MIN = 0.75;
/** Variance per pixel under which a patch or an overlap is blank and says nothing. */
const BLANK_PATCH = 9;
const BLANK_OVERLAP = 25;
const MIN_OVERLAP_PIXELS = 60;
const NO_MATCH: CropMatch = { score: 0, detail: 0, cover: 0 };

/** Area average, so fine structure does not alias. */
function resize(g: Grey, w: number, h: number): Grey {
  const d = new Float32Array(w * h);
  const xs = g.w / w;
  const ys = g.h / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * ys);
    const y1 = Math.max(y0 + 1, Math.min(g.h, Math.ceil((y + 1) * ys)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * xs);
      const x1 = Math.max(x0 + 1, Math.min(g.w, Math.ceil((x + 1) * xs)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += g.d[yy * g.w + xx]!;
      d[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { w, h, d };
}

function fit(g: Grey, long: number): Grey {
  const k = long / Math.max(g.w, g.h);
  return resize(g, Math.max(4, Math.round(g.w * k)), Math.max(4, Math.round(g.h * k)));
}

interface Patch {
  scale: number;
  w: number;
  h: number;
  /** Where the patch starts in the whole picture at this scale. */
  x: number;
  y: number;
  /** Pixels less their mean, and the sum of their squares. */
  d: Float32Array;
  energy: number;
}

/** A picture made ready once and compared with many. */
export interface PreparedImage {
  coarse: Grey;
  fine: Grey;
  patches: Patch[];
}

export function prepareImage(g: Grey): PreparedImage {
  const patches = SCALES.map((scale): Patch => {
    const small = fit(g, COARSE * scale);
    const w = Math.min(small.w, Math.max(4, Math.round(small.w * PATCH)));
    const h = Math.min(small.h, Math.max(4, Math.round(small.h * PATCH)));
    const x = (small.w - w) >> 1;
    const y = (small.h - h) >> 1;
    const d = new Float32Array(w * h);
    let mean = 0;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) mean += d[j * w + i] = small.d[(j + y) * small.w + i + x]!;
    mean /= d.length;
    let energy = 0;
    for (let i = 0; i < d.length; i++) {
      d[i]! -= mean;
      energy += d[i]! * d[i]!;
    }
    return { scale, w, h, x, y, d, energy };
  });
  return { coarse: fit(g, COARSE), fine: fit(g, FINE), patches };
}

/** Correlation of a patch with the part of `a` it lies on. */
function patchScore(a: Grey, p: Patch, ax: number, ay: number): number {
  const n = p.w * p.h;
  if (p.energy < n * BLANK_PATCH) return 0;
  let sum = 0;
  let squares = 0;
  let cross = 0;
  for (let y = 0; y < p.h; y++) {
    let i = (ay + y) * a.w + ax;
    let j = y * p.w;
    for (let x = 0; x < p.w; x++, i++, j++) {
      const v = a.d[i]!;
      sum += v;
      squares += v * v;
      cross += v * p.d[j]!;
    }
  }
  const energy = squares - (sum * sum) / n;
  return energy < n * BLANK_PATCH ? 0 : cross / Math.sqrt(energy * p.energy);
}

/** Where picture b lies on picture a: a pixel of b is at `x * scale + dx`, `y * scale + dy` in a. */
interface Placing {
  scale: number;
  dx: number;
  dy: number;
}

const inside = (g: Grey, x: number, y: number) => x >= 0 && y >= 0 && x <= g.w - 1 && y <= g.h - 1;

function sample(g: Grey, x: number, y: number): number {
  const x0 = Math.min(g.w - 2, Math.floor(x));
  const y0 = Math.min(g.h - 2, Math.floor(y));
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * g.w + x0;
  return (
    (g.d[i]! * (1 - fx) + g.d[i + 1]! * fx) * (1 - fy) +
    (g.d[i + g.w]! * (1 - fx) + g.d[i + g.w + 1]! * fx) * fy
  );
}

/** Running sums of a correlation. */
class Correlation {
  n = 0;
  private a = 0;
  private b = 0;
  private aa = 0;
  private bb = 0;
  private ab = 0;
  add(a: number, b: number) {
    this.n++;
    this.a += a;
    this.b += b;
    this.aa += a * a;
    this.bb += b * b;
    this.ab += a * b;
  }
  /** 0 when there is too little to compare, or either side varies less than `blank` per pixel. */
  value(blank: number): number {
    const n = this.n;
    if (n < MIN_OVERLAP_PIXELS) return 0;
    const va = this.aa - (this.a * this.a) / n;
    const vb = this.bb - (this.b * this.b) / n;
    if (va <= n * blank || vb <= n * blank) return 0;
    return (this.ab - (this.a * this.b) / n) / Math.sqrt(va * vb);
  }
}

function overlap(a: Grey, b: Grey, p: Placing, step: number): { score: number; cover: number } {
  const c = new Correlation();
  let all = 0;
  for (let y = 0; y < b.h; y += step)
    for (let x = 0; x < b.w; x += step) {
      all++;
      const ax = x * p.scale + p.dx;
      const ay = y * p.scale + p.dy;
      if (inside(a, ax, ay)) c.add(sample(a, ax, ay), b.d[y * b.w + x]!);
    }
  return { score: c.value(BLANK_OVERLAP), cover: c.n / all };
}

/** The correlation of what is left when each pixel loses the mean of its 5 by 5 surroundings. */
function detailScore(a: Grey, b: Grey, p: Placing): number {
  const on = new Float32Array(b.w * b.h).fill(NaN);
  for (let y = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++) {
      const ax = x * p.scale + p.dx;
      const ay = y * p.scale + p.dy;
      if (inside(a, ax, ay)) on[y * b.w + x] = sample(a, ax, ay);
    }
  const R = 2;
  const cells = (2 * R + 1) ** 2;
  const c = new Correlation();
  for (let y = R; y < b.h - R; y++)
    for (let x = R; x < b.w - R; x++) {
      let sa = 0;
      let sb = 0;
      for (let j = -R; j <= R; j++)
        for (let i = -R; i <= R; i++) {
          const k = (y + j) * b.w + x + i;
          sa += on[k]!;
          sb += b.d[k]!;
        }
      // Part of the surroundings lies outside the other picture.
      if (Number.isNaN(sa)) continue;
      const k = y * b.w + x;
      c.add(on[k]! - sa / cells, b.d[k]! - sb / cells);
    }
  return c.value(0);
}

/** Steps of the refinement: how much scale and place may move, and which pixels are read. */
const REFINE: readonly { scale: number; shift: number; step: number }[] = [
  { scale: 0.04, shift: 1.6, step: 3 },
  { scale: 0.02, shift: 0.8, step: 2 },
  { scale: 0.01, shift: 0.4, step: 2 },
  { scale: 0.005, shift: 0.2, step: 2 },
];
const REFINE_ROUNDS = 4;

/** Looks for `b`, drawn as large as `a` or smaller, on `a`. */
function findOn(a: PreparedImage, b: PreparedImage): CropMatch {
  let best = -1;
  let at: { p: Patch; x: number; y: number } | undefined;
  for (const p of b.patches)
    for (let y = 0; y + p.h <= a.coarse.h; y++)
      for (let x = 0; x + p.w <= a.coarse.w; x++) {
        const s = patchScore(a.coarse, p, x, y);
        if (s > best) {
          best = s;
          at = { p, x, y };
        }
      }
  if (!at || best < COARSE_MIN) return NO_MATCH;

  const k = a.fine.w / a.coarse.w;
  let place: Placing = { scale: at.p.scale, dx: (at.x - at.p.x) * k, dy: (at.y - at.p.y) * k };
  // Scale changes about the middle of b, so a change of scale does not also move it.
  const cx = b.fine.w / 2;
  const cy = b.fine.h / 2;
  for (const { scale: ds, shift, step } of REFINE) {
    let score = overlap(a.fine, b.fine, place, step).score;
    for (let round = 0; round < REFINE_ROUNDS; round++) {
      const from = place;
      let improved = false;
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (let l = -1; l <= 1; l++) {
            const scale = from.scale * (1 + i * ds);
            const next: Placing = {
              scale,
              dx: from.dx + (from.scale - scale) * cx + j * shift,
              dy: from.dy + (from.scale - scale) * cy + l * shift,
            };
            const s = overlap(a.fine, b.fine, next, step).score;
            if (s > score + 1e-6) {
              score = s;
              place = next;
              improved = true;
            }
          }
      if (!improved) break;
    }
  }
  return { ...overlap(a.fine, b.fine, place, 1), detail: detailScore(a.fine, b.fine, place) };
}

/** The better of the two ways round: either picture may be the crop. */
export function cropMatch(a: PreparedImage, b: PreparedImage): CropMatch {
  const [x, y] = [findOn(a, b), findOn(b, a)];
  return x.score >= y.score ? x : y;
}

export const isSamePhotograph = (m: CropMatch): boolean =>
  m.score >= SAME_SCORE && m.detail >= SAME_DETAIL && m.cover >= SAME_COVER;
