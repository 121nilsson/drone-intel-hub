import { GLYPH_HEIGHT, GLYPH_WIDTH, glyph, missingGlyphs } from "./bitmap-font";
import type { ControlCard } from "./reader-controls";

/**
 * Draws a control card as pixels. Dark grey block letters on a light, slightly uneven background
 * with mild noise, so a card is not far easier than a photograph of a plate while staying plainly
 * legible to a person. Nothing here is random: the seed decides every pixel, so a card is the same
 * picture every time and a test can compare two.
 */

const MARGIN = 4; // glyph cells around the text
const LETTER_GAP = 1; // glyph cells between letters
const LINE_GAP = 3; // glyph cells between lines

/** Deterministic numbers from a string seed (mulberry32 over an FNV hash). */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

export function renderControlCard(
  card: Pick<ControlCard, "id" | "lines">,
  opts: { scale?: number; seed?: string } = {},
): { rgba: Uint8Array; width: number; height: number } {
  const scale = Math.max(1, Math.floor(opts.scale ?? 6));
  const missing = missingGlyphs(card.lines.join(""));
  if (missing.length) throw new Error(`control card has no glyph for: ${missing.join(" ")}`);

  const columns = Math.max(...card.lines.map((l) => [...l].length));
  const cellsWide = MARGIN * 2 + columns * (GLYPH_WIDTH + LETTER_GAP) - LETTER_GAP;
  const cellsHigh =
    MARGIN * 2 + card.lines.length * GLYPH_HEIGHT + (card.lines.length - 1) * LINE_GAP;
  const width = cellsWide * scale;
  const height = cellsHigh * scale;

  const next = rng(`${opts.seed ?? card.id}:card`);
  // Which pixels are ink, at glyph resolution first.
  const ink = new Uint8Array(cellsWide * cellsHigh);
  card.lines.forEach((line, row) => {
    const top = MARGIN + row * (GLYPH_HEIGHT + LINE_GAP);
    [...line].forEach((ch, col) => {
      const rows = glyph(ch)!;
      const left = MARGIN + col * (GLYPH_WIDTH + LETTER_GAP);
      for (let y = 0; y < GLYPH_HEIGHT; y++)
        for (let x = 0; x < GLYPH_WIDTH; x++)
          if (rows[y]![x] === "#") ink[(top + y) * cellsWide + left + x] = 1;
    });
  });

  // A light paper that is a little darker on one side, ink that is dark grey rather than black.
  const paper = 232 + Math.floor(next() * 16);
  const fade = 8 + next() * 14;
  const inkTone = 38 + Math.floor(next() * 26);
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const on = ink[Math.floor(y / scale) * cellsWide + Math.floor(x / scale)] === 1;
      const noise = (next() - 0.5) * 24; // about +-12
      const base = on ? inkTone : paper - fade * (x / width);
      const v = clamp(base + noise);
      const i = (y * width + x) * 4;
      rgba[i] = v;
      rgba[i + 1] = v;
      rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
  }
  return { rgba, width, height };
}
