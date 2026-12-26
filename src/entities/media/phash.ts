/**
 * A perceptual hash of an image: a difference hash over a 9x8 grey grid, 64 bits as 16 hex digits.
 * Two copies of one photo (recompressed, resized, lightly watermarked) differ in a few bits; two
 * different photos differ in about half. A crop or a mirror is a different hash: that is a known
 * limit, not something this tries to fix.
 */

const W = 9;
const H = 8;

/** Mean luminance of each cell of a 9x8 grid laid over the picture (area average, so no aliasing). */
function greyGrid(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): number[] {
  const sum = new Array<number>(W * H).fill(0);
  const count = new Array<number>(W * H).fill(0);
  for (let y = 0; y < height; y++) {
    const gy = Math.min(H - 1, Math.floor((y * H) / height));
    for (let x = 0; x < width; x++) {
      const gx = Math.min(W - 1, Math.floor((x * W) / width));
      const i = (y * width + x) * 4;
      const cell = gy * W + gx;
      sum[cell]! += rgba[i]! * 0.299 + rgba[i + 1]! * 0.587 + rgba[i + 2]! * 0.114;
      count[cell]!++;
    }
  }
  return sum.map((s, i) => (count[i] ? s / count[i]! : 0));
}

/** The hash of decoded pixels, or undefined for a picture too small to say anything about. */
export function perceptualHash(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): string | undefined {
  if (width < W || height < H || rgba.length < width * height * 4) return undefined;
  const grid = greyGrid(rgba, width, height);
  let hex = "";
  let nibble = 0;
  let bits = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W - 1; x++) {
      nibble = (nibble << 1) | (grid[y * W + x]! > grid[y * W + x + 1]! ? 1 : 0);
      if (++bits % 4 === 0) {
        hex += nibble.toString(16);
        nibble = 0;
      }
    }
  return hex;
}

const POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
const HASH = /^[0-9a-f]{16}$/;

/** Bits that differ between two hashes; 64 when either is not a hash. */
export function hashDistance(a: string, b: string): number {
  if (!HASH.test(a) || !HASH.test(b)) return 64;
  let d = 0;
  for (let i = 0; i < 16; i++) d += POPCOUNT[parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16)]!;
  return d;
}

const setBits = (h: string) => hashDistance(h, "0000000000000000");

/** How many of the 64 bits may differ and the two still be called one photo. */
export const SAME_PHOTO_BITS = 6;
/**
 * A hash with almost no set bits, or almost all, comes from a picture with no gradients to speak
 * of: a black frame, a white card, a flat banner. Such hashes collide across unrelated pictures,
 * so they never say "the same photo".
 */
const FLAT_BITS = 8;
export const isFlatHash = (h: string) => {
  const n = setBits(h);
  return n < FLAT_BITS || n > 64 - FLAT_BITS;
};

/** Whether two hashes are one photo. A flat hash never is, not even of itself. */
export function samePhoto(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b || isFlatHash(a) || isFlatHash(b)) return false;
  return hashDistance(a, b) <= SAME_PHOTO_BITS;
}

/** How many bits the rows of a hash differ from its most typical row, all together. */
function rowSpread(h: string): number {
  const rows = Array.from({ length: 8 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  const bits = (n: number) => POPCOUNT[n >> 4]! + POPCOUNT[n & 15]!;
  return Math.min(...rows.map((a) => rows.reduce((sum, b) => sum + bits(a ^ b), 0)));
}

const TYPICAL_ROW_SPREAD = 8;
const COPY_BITS = 4;

/**
 * Whether two hashes are one photo surely enough to delete or hide the one because of the other. A
 * lit subject on a dark ground gives eight nearly equal rows whatever it shows: by `samePhoto` a
 * portrait, a fighter and a submarine were one photo. Of 84 pairs `samePhoto` joins and the image
 * model tells apart this one joins none, and of 599 pairs that do look alike it keeps 493
 * (4,525 pictures, 2026-12-26). A copy it misses only stays.
 */
export function surelySamePhoto(a: string | undefined, b: string | undefined): boolean {
  if (!samePhoto(a, b)) return false;
  return (
    hashDistance(a!, b!) <= COPY_BITS &&
    rowSpread(a!) >= TYPICAL_ROW_SPREAD &&
    rowSpread(b!) >= TYPICAL_ROW_SPREAD
  );
}

/** Whether two sets of hashes share a photo. */
export function sharePhoto(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (!a?.length || !b?.length) return false;
  return a.some((x) => b.some((y) => samePhoto(x, y)));
}

/**
 * How far apart in time two posts may be and a shared photo still make them one witness. A fresh
 * photo is reposted within days; a file photo comes back for months, and two reports a year apart
 * that both reach for the same stock picture are not one report.
 */
export const SAME_PHOTO_WINDOW_MS = 7 * 86_400_000;

/** Two publication times fall inside the shared-photo window. An unknown time does not. */
export function withinPhotoWindow(a: string | undefined, b: string | undefined): boolean {
  const [x, y] = [Date.parse(a ?? ""), Date.parse(b ?? "")];
  if (Number.isNaN(x) || Number.isNaN(y)) return false;
  return Math.abs(x - y) <= SAME_PHOTO_WINDOW_MS;
}
