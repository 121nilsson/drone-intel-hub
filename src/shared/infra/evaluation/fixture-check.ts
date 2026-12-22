import { normalizeExtraction } from "@/entities/normalization/apply";
import { phoneticKey } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";
import type { IntelExtractor } from "@/shared/contracts/ai";
import type { EvalFixture, EvalMismatch } from "./evaluation-types";
import { comparableSpecs, numbersClose, type Norm } from "./compare";
import { namesOf } from "./identity";
import { parseRange } from "@/entities/normalization/numeric";
import { upToIsTheFigure } from "@/entities/normalization/stated-maximum";

/**
 * Replays fixtures against a fresh heuristic run, and turns known bad outputs and agreements into
 * the fixture corpus that eval-corpus.test.ts keeps replaying.
 */

/**
 * The number a reading states, for grading against an answer key that holds bare numbers. A model
 * that copies "more than 150 km" or "up to 48" has read the figure; graded on its point alone it
 * counted as missed. "Less than X" is not X, and a span is its top only for an attribute that is
 * itself a maximum ("450-900 km" of maximum range).
 */
function statedNumber(g: Norm): number | undefined {
  if (g.canonical !== undefined) return g.canonical;
  // A count has no unit, so no quantity was read from it: its wording is parsed here.
  const r = g.range ?? (g.canonicalUnit ? undefined : parseRange(String(g.value)));
  if (!r) return undefined;
  if (r.value !== undefined) return r.value;
  if (r.qualifier === "range") return upToIsTheFigure(g.semantic) ? r.max : undefined;
  if (r.qualifier === "less_than") return undefined;
  return r.max ?? r.min;
}

/** Whether a produced figure is the one a fixture states (or forbids). Value absent: any value. */
export function specMatches(
  g: Norm,
  want: { semantic: string; value?: number | string; unit?: string },
): boolean {
  if (g.semantic !== want.semantic) return false;
  if (want.value === undefined) return true;
  if (typeof want.value === "number") {
    const stated = statedNumber(g);
    return (
      stated !== undefined &&
      numbersClose(stated, want.value) &&
      (g.canonicalUnit ?? "") === (want.unit ?? "")
    );
  }
  return String(g.value).toLowerCase() === String(want.value).toLowerCase();
}

/** Checks one fixture against a fresh heuristic run; returns failing expectations. Pure. */
export async function checkFixture(
  fx: EvalFixture,
  heuristic: IntelExtractor,
  catalog: Drone[] = [],
) {
  const heur = normalizeExtraction(await heuristic.extract(fx.text, catalog)).extraction;
  const got = comparableSpecs(heur);
  const missing = fx.expect.filter((e) => !got.some((g) => specMatches(g, e)));
  const forbidden = (fx.forbid ?? []).filter((f) => got.some((g) => specMatches(g, f)));
  const names = namesOf(heur);
  const missingNames = (fx.expectNames ?? []).filter((n) => !names.includes(phoneticKey(n)));
  return { missing, missingNames, forbidden };
}

/** Build regression fixtures from known bad outputs; replayed to ensure they stay fixed. */
export function mismatchesToFixtures(mismatches: EvalMismatch[], limit = 50): EvalFixture[] {
  const byKey = new Map<string, EvalMismatch>();
  for (const m of mismatches) {
    // Only forbid when the heuristic produced a value the reference did not corroborate.
    // wrongKey (right value, wrong key) is a normalization issue, not a heuristic error.
    if (m.matchType === "falsePositive") {
      const k = `${m.candidateId}|${m.specKey}`;
      if (!byKey.has(k)) byKey.set(k, m);
    }
  }
  return [...byKey.values()].slice(0, limit).map((m) => ({
    id: `neg-${m.candidateId}-${m.specKey}`,
    source: m.source,
    text: m.text,
    expect: [],
    forbid: [
      {
        semantic: m.specKey,
        ...(m.heuristicValue !== null ? { value: m.heuristicValue } : {}),
        ...(m.heuristicUnit ? { unit: m.heuristicUnit } : {}),
      },
    ],
  }));
}

/** JSON corpus for src/test/fixtures/eval-corpus.json (merged by id with an existing one). */
export function fixturesToCorpus(
  fixtures: EvalFixture[],
  existing: EvalFixture[] = [],
  limit = 50,
): EvalFixture[] {
  const byId = new Map(existing.map((f) => [f.id, f]));
  for (const f of fixtures.slice(0, limit)) byId.set(f.id, f);
  return [...byId.values()];
}
