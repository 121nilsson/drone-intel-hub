import { describe, expect, it } from "vitest";
import multi from "./fixtures/eval-multi.json";
import { fold } from "@/entities/drone/verification-evidence";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";

/**
 * The multi-system probe posts are answers the probes grade per system. An answer filed under a
 * system the post is not graded on, or quoting text the post does not hold, would be a silent
 * wrong key.
 */
describe("the multi-system probe posts", () => {
  const fixtures = multi as EvalFixture[];

  it("answer every figure for one of the post's graded systems, from the post's own text", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(64);
    const bad = fixtures.flatMap((fx) =>
      fx.expect
        .filter(
          (e) =>
            !e.system ||
            !fx.expectNames?.includes(e.system) ||
            !e.sentence ||
            !fold(fx.text).includes(fold(e.sentence)),
        )
        .map((e) => `${fx.id}: ${e.system} ${e.semantic}`),
    );
    expect(bad).toEqual([]);
  });
});
