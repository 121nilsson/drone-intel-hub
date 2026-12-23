import { claimCounts } from "./claim-review";
import { isHardwareFigure } from "./headline-figure";
import { attributeSemantic } from "./spec-engine";
import type { Drone } from "./types";

/** The measures an entry holds a counted number for. */
const measured = (d: Pick<Drone, "specs">): Set<string> =>
  new Set(
    d.specs
      .filter((s) => s.claims.some((c) => claimCounts(c) && /\d/.test(String(c.value))))
      .map((s) => ({ s, semantic: attributeSemantic(s) }))
      .filter((x) => isHardwareFigure(x.s, x.semantic))
      .map((x) => x.semantic),
  );

/**
 * The counterpart a comparison says most about: the one with figures for most of the same measures.
 * The first linked one wins a tie, and undefined means none is linked. Pure.
 */
export function bestCounterpart(
  d: Pick<Drone, "specs">,
  counterparts: readonly Drone[],
): Drone | undefined {
  const own = measured(d);
  let best: { system: Drone; shared: number } | undefined;
  for (const system of counterparts) {
    const shared = [...measured(system)].filter((m) => own.has(m)).length;
    if (!best || shared > best.shared) best = { system, shared };
  }
  return best?.system;
}
