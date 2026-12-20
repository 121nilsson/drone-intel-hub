import { describe, expect, it } from "vitest";
import corpus from "./fixtures/eval-corpus.json";
import multi from "./fixtures/eval-multi.json";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import {
  measureRegions,
  perSystemFixtures,
  regionVerdict,
} from "@/shared/infra/evaluation/region-measure";

/**
 * The region rule on the git corpus, without a model (step 2 of docs/plans/two-step-extraction.md).
 * On the 64 multi-system posts (2026-12-20) it is under the plan's bar: 5.7 % of the expected
 * figures stand only in another system's region (at most 5 % allowed), so variant A does not
 * land. The test holds the rule where it was measured, so a change to the rule or to the answers
 * that files more figures falsely fails the build, and says when it clears the bars.
 * `npx tsx scripts/region-measure.ts` prints the tallies.
 */
describe("the region rule on the multi-system posts of the git corpus", () => {
  const fixtures = [...corpus, ...multi] as EvalFixture[];
  const measure = measureRegions(fixtures);

  it("files no more figures in another system's region than when it was measured", () => {
    expect(measure.all.figures).toBeGreaterThanOrEqual(193);
    expect(measure.all.wrongOnly).toBeLessThanOrEqual(11);
    expect(measure.all.right).toBeGreaterThanOrEqual(182);
  });

  it("is under the plan's bars today: a change that clears them updates the plan", () => {
    expect(regionVerdict(measure.all)).toBe("fails");
  });

  it("finds every answer's sentence in its post", () => {
    const lost = perSystemFixtures(fixtures).flatMap((fx) =>
      fx.expect
        .filter((e) => e.sentence && measureRegions([{ ...fx, expect: [e] }]).all.unlocated > 0)
        .map((e) => `${fx.id}: ${e.sentence}`),
    );
    expect(lost).toEqual([]);
    expect(measure.all.unlocated).toBe(0);
  });
});
