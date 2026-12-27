import { isSamePhotograph, type CropMatch, type Grey } from "./crop-match";

/**
 * Whether two files are copies of one whole picture: re-encoded, resized, brightened, but with
 * no place in it changed. `cropMatch` answers for the picture as a whole, and there a daily card and
 * the card of the day before agree (0.99 in detail for two maps of the front a week apart): what
 * differs is a date and some figures in a few places. So this looks at the place that differs most.
 * Pure.
 */

/** Both pictures are drawn on a square this wide, whatever their shape: a crop then differs too. */
export const COPY_SIDE = 480;
const BLOCK = 16;

/**
 * The most a block of a copy differs, in levels of one colour. Measured on the 580 pairs of stored
 * pictures in different posts whose hashes are near (2026-12-27). Of the 162 pairs that are two
 * pictures of one size from one source, nearly all of them cards and maps on one template, the
 * closest differs by 75; with one small part of such a card pasted into the other, the closest of
 * 120 differs by 47. Of 269 copies in the same framing 241 stay under this. A crop, or a copy with a
 * mark drawn on it, does not, and is only kept as a picture of its own.
 *
 * Not seen: one digit in type too small to read at COPY_SIDE (28 px on a card 1280 wide), and changes
 * between two pictures that are both nearly black.
 */
const MAX_BLOCK_DIFFERENCE = 25;

/**
 * How much the most different block of two equally large pictures differs (root mean square, in grey
 * levels), after the brightness and contrast of `a` are fitted to `b`. Infinite when the sizes differ.
 */
export function worstBlock(a: Grey, b: Grey): number {
  if (a.w !== b.w || a.h !== b.h) return Infinity;
  const n = a.w * a.h;
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sab = 0;
  for (let i = 0; i < n; i++) {
    const [x, y] = [a.d[i]!, b.d[i]!];
    sa += x;
    sb += y;
    saa += x * x;
    sab += x * y;
  }
  const variance = saa / n - (sa / n) ** 2;
  const gain = variance > 0 ? (sab / n - (sa / n) * (sb / n)) / variance : 1;
  const offset = sb / n - gain * (sa / n);
  let worst = 0;
  for (let by = 0; by < a.h; by += BLOCK)
    for (let bx = 0; bx < a.w; bx += BLOCK) {
      let sum = 0;
      let count = 0;
      for (let y = by; y < Math.min(a.h, by + BLOCK); y++)
        for (let x = bx; x < Math.min(a.w, bx + BLOCK); x++) {
          const k = y * a.w + x;
          sum += (b.d[k]! - gain * a.d[k]! - offset) ** 2;
          count++;
        }
      worst = Math.max(worst, Math.sqrt(sum / count));
    }
  return worst;
}

/**
 * The most two pictures differ in one place, over their colour planes: two colours of one brightness
 * (the two sides of a front) are one grey. Taken both ways round, since the difference is counted in
 * the levels of the second picture and a dark one has few.
 */
export const worstPlace = (a: readonly Grey[], b: readonly Grey[]): number =>
  Math.max(...a.flatMap((x, i) => [worstBlock(x, b[i]!), worstBlock(b[i]!, x)]));

/** `whole` compares the pictures as they are; `a` and `b` are their planes drawn COPY_SIDE square. */
export const isSameCopy = (whole: CropMatch, a: readonly Grey[], b: readonly Grey[]): boolean =>
  isSamePhotograph(whole) && worstPlace(a, b) <= MAX_BLOCK_DIFFERENCE;
