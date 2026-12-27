import { describe, expect, it } from "vitest";
import type { CropMatch, Grey } from "@/entities/media/crop-match";
import { isSameCopy, worstBlock, worstPlace } from "@/entities/media/same-copy";

const SIDE = 64;
type Rgb = [number, number, number];
const planes = (at: (x: number, y: number) => Rgb): Grey[] =>
  [0, 1, 2].map((c) => ({
    w: SIDE,
    h: SIDE,
    d: Float32Array.from({ length: SIDE * SIDE }, (_, i) => at(i % SIDE, Math.floor(i / SIDE))[c]!),
  }));
const grey = (v: number): Rgb => [v, v, v];

/** A card: light and dark stripes. `figure` is the level of a 6 by 6 mark on it. */
const card =
  (figure?: number) =>
  (x: number, y: number): Rgb =>
    figure !== undefined && x >= 20 && x < 26 && y >= 20 && y < 26
      ? grey(figure)
      : grey(Math.floor(x / 8) % 2 ? 180 : 60);
const lit =
  (at: (x: number, y: number) => Rgb, gain: number, offset = 0) =>
  (x: number, y: number): Rgb =>
    at(x, y).map((v) => v * gain + offset) as Rgb;

const ALIKE: CropMatch = { score: 0.99, detail: 0.99, cover: 1 };

describe("isSameCopy", () => {
  it("is true for a copy with another brightness and contrast", () => {
    const [a, b] = [planes(card()), planes(lit(card(), 0.7, 40))];
    expect(worstPlace(a, b)).toBeLessThan(1);
    expect(isSameCopy(ALIKE, a, b)).toBe(true);
  });

  it("is false when one small place differs, however alike the whole is", () => {
    const [a, b] = [planes(card()), planes(card(255))];
    // Over the limit of 25, and under the least of any real pair of cards.
    expect(worstPlace(a, b)).toBeGreaterThan(25);
    expect(worstPlace(a, b)).toBeLessThan(75);
    expect(isSameCopy(ALIKE, a, b)).toBe(false);
  });

  it("is false when the pictures as a whole are not one photograph", () => {
    const a = planes(card());
    expect(isSameCopy({ score: 0.6, detail: 0.1, cover: 1 }, a, a)).toBe(false);
  });

  it("sees a front that moved between two colours of one brightness", () => {
    // 0.299 r + 0.587 g + 0.114 b is 110 for both.
    const front =
      (at: number) =>
      (x: number): Rgb =>
        x < at ? [220, 60, 80] : [60, 128, 150];
    const [a, b] = [planes(front(24)), planes(front(40))];
    expect(isSameCopy(ALIKE, a, b)).toBe(false);
  });

  it("answers the same both ways when one picture is dark", () => {
    const [a, b] = [planes(card()), planes(lit(card(255), 0.2))];
    expect(worstBlock(a[0]!, b[0]!)).toBeLessThan(25);
    expect(isSameCopy(ALIKE, a, b)).toBe(false);
    expect(isSameCopy(ALIKE, b, a)).toBe(false);
  });

  it("never compares pictures drawn at different sizes", () => {
    const small: Grey = { w: 2, h: 2, d: new Float32Array(4) };
    expect(worstBlock(small, planes(card())[0]!)).toBe(Infinity);
  });
});
