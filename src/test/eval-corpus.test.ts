import { describe, expect, it } from "vitest";
import corpus from "./fixtures/eval-corpus.json";
import catalog from "./fixtures/eval-catalog.json";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { checkFixture, type EvalFixture } from "@/shared/infra/evaluation/evaluation";
import type { Drone } from "@/entities/drone/types";

const fixtures = corpus as EvalFixture[];
const drones = catalog as Drone[];
const heuristic = new HeuristicExtractor(1);

/**
 * Answers the corpus holds under a key that is wrong or less exact than the post, locked in when
 * the heuristic could read no better: a video link's "Link range" as the system's range, a top speed
 * as a plain one, a week's barrage as missiles carried. The heuristic has to read the right key
 * and may not read the old one. The corpus file keeps the old answer, because the verifier's
 * known-answer baseline is built from it; correct both there and drop the row here.
 */
type Answer = EvalFixture["expect"][number];
const CORRECTED: Record<string, { was: Answer; is?: string }[]> = {
  "4d3a9286": [{ was: { semantic: "range.max", value: 35, unit: "km" }, is: "range.link" }],
  de1c8ce7: [{ was: { semantic: "range.max", value: 35, unit: "km" }, is: "range.link" }],
  f01c101c: [{ was: { semantic: "range.max", value: 35, unit: "km" }, is: "range.link" }],
  f5246c76: [{ was: { semantic: "range.max", value: 35, unit: "km" }, is: "range.link" }],
  "9343aa98": [{ was: { semantic: "range.max", value: 100, unit: "km" }, is: "range.link" }],
  d59415cc: [{ was: { semantic: "range.max", value: 50, unit: "km" }, is: "range.link" }],
  ecfd50a8: [{ was: { semantic: "range.max", value: 25, unit: "km" }, is: "range.engagement" }],
  "2fd5e8f1": [{ was: { semantic: "speed.stated", value: 100, unit: "km/h" }, is: "speed.max" }],
  "5d4c3d44": [{ was: { semantic: "speed.stated", value: 105, unit: "km/h" }, is: "speed.max" }],
  "1bea2e0f": [{ was: { semantic: "payload.missile.count", value: 66 } }],
  // "94 meters in length and 14 meters in width".
  b9add82f: [{ was: { semantic: "dimension.length", value: 14, unit: "m" } }],
};

/** Names locked in from an ordinary word, or from the family inside a numbered variant's name. */
const NOT_NAMED: Record<string, string> = {
  "1bea2e0f": "AHEAD",
  b1008600: "AHEAD",
  b9add82f: "AHEAD",
  // «Герань-5», which is found.
  "4a7bb207": "Geran",
  // A grille welded on an armoured vehicle: «мангал».
  ab5a2f2f: "MANGAL",
};

function corrected(fx: EvalFixture): EvalFixture {
  const rows = CORRECTED[fx.id.slice(0, 8)] ?? [];
  const isRow = (e: Answer) =>
    rows.find((r) => r.was.semantic === e.semantic && r.was.value === e.value);
  const wrongName = NOT_NAMED[fx.id.slice(0, 8)];
  return {
    ...fx,
    expectNames: (fx.expectNames ?? []).filter((n) => n !== wrongName),
    expect: fx.expect.flatMap((e) => {
      const row = isRow(e);
      if (!row) return [e];
      return row.is ? [{ ...e, semantic: row.is }] : [];
    }),
    forbid: [...(fx.forbid ?? []), ...rows.map((r) => r.was)],
  };
}

describe("eval corpus regressions", () => {
  if (fixtures.length === 0) it.skip("corpus is empty — export from /evaluation", () => {});
  it("corrects only answers the corpus still holds", () => {
    for (const [id, rows] of Object.entries(CORRECTED))
      for (const { was } of rows) {
        const fx = fixtures.find((f) => f.id.startsWith(id));
        expect(fx?.expect, id).toContainEqual(was);
      }
    for (const [id, name] of Object.entries(NOT_NAMED))
      expect(fixtures.find((f) => f.id.startsWith(id))?.expectNames, id).toContain(name);
  });
  for (const fx of fixtures) {
    it(`${fx.source} (${fx.id.slice(0, 8)})`, async () => {
      const r = await checkFixture(corrected(fx), heuristic, drones);
      expect(r.missing).toEqual([]);
      expect(r.missingNames).toEqual([]);
      // A reading once locked in by mistake ("1,000 missiles" as zero) must stay gone.
      expect(r.forbidden).toEqual([]);
    });
  }
});
