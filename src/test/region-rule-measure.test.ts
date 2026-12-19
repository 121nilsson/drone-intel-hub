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
 * Fails the build when the rule files too few expected figures in their own system's region, or
 * too many only in another's, so a change to the rule or to the answers is measured where it is
 * made. Under 20 multi-system posts it says nothing. `npx tsx scripts/region-measure.ts` prints
 * the tallies.
 */
describe("the region rule on the multi-system posts of the git corpus", () => {
  const fixtures = [...corpus, ...multi] as EvalFixture[];
  const measure = measureRegions(fixtures);

  it("clears its bars, or has too few posts to tell", () => {
    expect(regionVerdict(measure.all)).not.toBe("fails");
  });

  it("finds every answer's sentence in its post", () => {
    const lost = perSystemFixtures(fixtures).flatMap((fx) =>
      fx.expect
        .filter((e) => e.sentence && !measureRegions([{ ...fx, expect: [e] }]).all.figures)
        .map((e) => `${fx.id}: ${e.sentence}`),
    );
    expect(lost).toEqual([]);
    expect(measure.all.unlocated).toBe(0);
  });
});
