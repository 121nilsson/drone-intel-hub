import { describe, expect, it } from "vitest";
import corpus from "./fixtures/eval-corpus.json";
import catalog from "./fixtures/eval-catalog.json";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { checkFixture, type EvalFixture } from "@/shared/infra/evaluation/evaluation";
import type { Drone } from "@/entities/drone/types";

const fixtures = corpus as EvalFixture[];
const drones = catalog as Drone[];
const heuristic = new HeuristicExtractor(1);

const SPEEDS = ["speed.stated", "speed.max", "speed.cruise"];

/** A forbidden speed is a link's limit, so it is wrong under every speed key it is not expected at. */
function forbidEverySpeed(fx: EvalFixture): EvalFixture {
  const forbid = (fx.forbid ?? []).flatMap((f) =>
    SPEEDS.includes(f.semantic)
      ? SPEEDS.filter(
          (semantic) => !fx.expect.some((e) => e.semantic === semantic && e.value === f.value),
        ).map((semantic) => ({ ...f, semantic }))
      : [f],
  );
  return { ...fx, forbid };
}

describe("eval corpus regressions", () => {
  if (fixtures.length === 0) it.skip("corpus is empty — export from /evaluation", () => {});
  for (const fx of fixtures) {
    it(`${fx.source} (${fx.id.slice(0, 8)})`, async () => {
      const r = await checkFixture(forbidEverySpeed(fx), heuristic, drones);
      expect(r.missing).toEqual([]);
      expect(r.missingNames).toEqual([]);
      // A reading once locked in by mistake ("1,000 missiles" as zero) must stay gone.
      expect(r.forbidden).toEqual([]);
    });
  }
});
