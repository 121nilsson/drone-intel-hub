import { describe, expect, it } from "vitest";
import { signTest } from "@/shared/infra/evaluation/variant-compare.server";

describe("the comparison's sign test", () => {
  it("is 1 with no posts that differ, and for an even split", () => {
    expect(signTest(0, 0)).toBe(1);
    expect(signTest(3, 3)).toBe(1);
  });

  it("gives the exact two-sided binomial tail", () => {
    // 8 of 8 one way: 2 * (1/256).
    expect(signTest(8, 0)).toBeCloseTo(2 / 256, 10);
    // 9 of 10: 2 * (1 + 10) / 1024.
    expect(signTest(9, 1)).toBeCloseTo(22 / 1024, 10);
    expect(signTest(1, 9)).toBeCloseTo(22 / 1024, 10);
  });
});
