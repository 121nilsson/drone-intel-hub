import { describe, expect, it } from "vitest";
import {
  GLYPH_CHARS,
  GLYPH_HEIGHT,
  GLYPH_WIDTH,
  glyph,
  missingGlyphs,
} from "@/entities/media/bitmap-font";
import { renderControlCard } from "@/entities/media/control-card";
import { drawControlCards } from "@/entities/media/reader-controls";

const hamming = (a: string, b: string): number => {
  const x = glyph(a)!.join("");
  const y = glyph(b)!.join("");
  let n = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) n++;
  return n;
};

describe("bitmap font", () => {
  it("draws every glyph as seven rows of five cells", () => {
    for (const ch of GLYPH_CHARS) {
      const rows = glyph(ch)!;
      expect(rows, ch).toHaveLength(GLYPH_HEIGHT);
      for (const r of rows) expect(r, ch).toMatch(/^[#.]{5}$/);
      expect(r5(rows)).toBe(GLYPH_WIDTH);
    }
  });

  it("covers every character of every card drawn from 200 seeds, in both scripts", () => {
    const seen = new Set<string>();
    for (let s = 0; s < 200; s++)
      for (const card of drawControlCards(`seed-${s}`, 12, {}))
        for (const line of card.lines) for (const ch of line) seen.add(ch);
    expect(seen.size).toBeGreaterThan(40);
    expect(missingGlyphs([...seen].join(""))).toEqual([]);
    expect([...seen].some((c) => /[Ѐ-ӿ]/.test(c))).toBe(true);
  });

  it("reports the characters it cannot draw", () => {
    expect(missingGlyphs("AB 12 é€")).toEqual(["é", "€"]);
  });

  it("gives every digit a shape of its own", () => {
    const digits = "0123456789".split("");
    for (const a of digits)
      for (const b of digits)
        if (a < b) expect(hamming(a, b), `${a}${b}`).toBeGreaterThanOrEqual(5);
  });

  it("keeps a digit apart from the letters it could be mistaken for", () => {
    const pairs: [string, string][] = [
      ["0", "O"],
      ["0", "D"],
      ["0", "Q"],
      ["1", "I"],
      ["1", "L"],
      ["2", "Z"],
      ["3", "З"],
      ["3", "Z"],
      ["5", "S"],
      ["6", "G"],
      ["8", "B"],
      ["4", "Ч"],
      ["9", "Я"],
    ];
    for (const [a, b] of pairs) expect(hamming(a, b), `${a} ${b}`).toBeGreaterThanOrEqual(3);
  });
});

function r5(rows: readonly string[]): number {
  return new Set(rows.map((r) => r.length)).size === 1 ? rows[0]!.length : -1;
}

describe("renderControlCard", () => {
  const card = drawControlCards("render", 1, {})[0]!;
  const cyr = drawControlCards("render", 2, { latin: { decided: 5, errors: 0 } })[0]!;

  it("is the same picture for the same seed and another for another seed", () => {
    const a = renderControlCard(card, { seed: "one" });
    const b = renderControlCard(card, { seed: "one" });
    const c = renderControlCard(card, { seed: "two" });
    expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba))).toBe(true);
    expect(Buffer.from(a.rgba).equals(Buffer.from(c.rgba))).toBe(false);
  });

  it("has the size its text and margins give, scaled", () => {
    const longest = Math.max(...card.lines.map((l) => [...l].length));
    const cols = 8 + longest * 6 - 1;
    const rowsN = 8 + card.lines.length * 7 + (card.lines.length - 1) * 3;
    const r = renderControlCard(card);
    expect(r.width).toBe(cols * 6);
    expect(r.height).toBe(rowsN * 6);
    expect(r.rgba.length).toBe(r.width * r.height * 4);
    expect(renderControlCard(card, { scale: 3 }).width).toBe(cols * 3);
  });

  it("draws dark text on a light, not pure white, background", () => {
    for (const c of [card, cyr]) {
      const r = renderControlCard(c, { scale: 4 });
      const margin = 4 * 4; // the margin cells contain no ink
      const light: number[] = [];
      const dark: number[] = [];
      for (let y = 0; y < r.height; y++)
        for (let x = 0; x < r.width; x++) {
          const v = r.rgba[(y * r.width + x) * 4]!;
          const inMargin = x < margin || y < margin;
          if (inMargin) light.push(v);
          else if (v < 110) dark.push(v);
        }
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      expect(dark.length).toBeGreaterThan(200);
      expect(mean(dark)).toBeLessThan(90);
      expect(mean(dark)).toBeGreaterThan(10);
      expect(mean(light)).toBeGreaterThan(190);
      expect(mean(light)).toBeLessThan(250);
    }
  });

  it("refuses a card with a character the font cannot draw", () => {
    expect(() => renderControlCard({ id: "x", lines: ["MODEL é"] })).toThrow(/no glyph/);
  });
});
