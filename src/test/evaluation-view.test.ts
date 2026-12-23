import { describe, expect, it } from "vitest";
import { f1Bound, wilson } from "@/entities/drone/wilson";
import { latestResult, scoreWords } from "@/features/evaluation/latest-result";
import { ruleEffect } from "@/features/evaluation/rule-effect";
import type { RecallReport } from "@/entities/drone/recall";
import type { Prf } from "@/shared/infra/evaluation/evaluation";

const prf = (tp: number, fp: number, fn = 0): Prf => ({
  tp,
  fp,
  fn,
  precision: 0,
  recall: 0,
  f1: 0,
});
const recall = (num: number, den: number) =>
  ({
    overall: { recall: { num, den, ratio: den ? num / den : null } },
  }) as unknown as RecallReport;

describe("the bound of an F1", () => {
  it("is the score itself with a range around it and the cases it was counted from", () => {
    const b = f1Bound({ tp: 43, fp: 69, fn: 49 })!;
    expect(b.f1).toBeCloseTo((2 * 43) / (2 * 43 + 69 + 49), 10);
    expect(b.cases).toBe(161);
    expect(b.lower).toBeLessThan(b.f1);
    expect(b.upper).toBeGreaterThan(b.f1);
  });

  it("is the Wilson bound of the share read right, carried over to F1", () => {
    const { lower } = wilson(8, 10);
    expect(f1Bound({ tp: 8, fp: 1, fn: 1 })!.lower).toBeCloseTo((2 * lower) / (1 + lower), 10);
  });

  it("narrows with more cases, and there is none without any", () => {
    const wide = f1Bound({ tp: 4, fp: 3, fn: 3 })!;
    const narrow = f1Bound({ tp: 400, fp: 300, fn: 300 })!;
    expect(narrow.upper - narrow.lower).toBeLessThan(wide.upper - wide.lower);
    expect(f1Bound({ tp: 0, fp: 0, fn: 0 })).toBeUndefined();
  });
});

describe("the latest result", () => {
  const score = { f1: 0.42, counts: { tp: 43, fp: 69, fn: 49 }, generatedAt: "2026-12-22T03:45Z" };

  it("is one sentence with recall first", () => {
    expect(latestResult(recall(9, 159), score)).toMatch(
      /^The system has found 9 of the 159 systems on the reference list itself \(6\s?%\), and the rule-based reader scored F1 0\.42, between 0\.\d\d and 0\.\d\d, from 161 figures, on 2026-12-22\.$/,
    );
  });

  it("leaves out what has not been measured instead of saying zero", () => {
    expect(latestResult(null, score)).toMatch(/^The rule-based reader/);
    expect(latestResult(recall(0, 0), undefined)).toBeUndefined();
  });

  it("says that the number of figures was not stored rather than leaving the score bare", () => {
    expect(scoreWords(0.42, undefined)).toBe("0.42, number of figures not stored");
  });
});

describe("what a rule changed", () => {
  it("lists right and wrong before and after, only for what it changed", () => {
    expect(
      ruleEffect({
        before: { spec: prf(10, 42), name: prf(85, 879), matchId: prf(5, 5) },
        after: { spec: prf(10, 42), name: prf(85, 864), matchId: prf(5, 5) },
      }),
    ).toEqual([
      {
        id: "name",
        label: "System names",
        right: { before: 85, after: 85 },
        wrong: { before: 879, after: 864 },
      },
    ]);
  });
});
