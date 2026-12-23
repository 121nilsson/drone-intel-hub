import {
  ewEmitters,
  ewMatrix,
  isKineticDefender,
  kineticEnvelope,
} from "@/entities/normalization/ew-matrix";
import { evidenceOf } from "./evidence";
import { compareSystems } from "./spec-difference";
import { familyRoot, firstCounterparts, resolveRelations } from "./system-hierarchy";
import type { Drone } from "./types";

/**
 * Pairs worth comparing. Two kinds: a system against something that counters it, and two of the
 * same kind with confirmed figures to compare. A pair is only suggested when the page would have an
 * answer for it: a recorded counterpart without one common or checkable figure is not. Pure.
 */
export interface SuggestedPair {
  a: Drone;
  b: Drone;
  why: "counters" | "same_kind";
  /** What the comparison would rest on: checks with an answer, or measures confirmed on both sides. */
  basis: number;
}

/** Checks that say `defender` can counter `target`; none when one says that it cannot. */
function answers(target: Drone, defender: Drone): number {
  const kinetic = kineticEnvelope(target, defender);
  if (kinetic.some((r) => r.verdict === "outside")) return 0;
  return (
    ewMatrix(target, defender).rows.filter(
      (r) => r.verdict === "jammed" || r.verdict === "contested",
    ).length + kinetic.filter((r) => r.verdict === "in_envelope").length
  );
}

const confirmed = (a: Drone, b: Drone) =>
  compareSystems(a, b).shared.filter((r) => r.difference && r.a.confirmed && r.b.confirmed);

/** A boat of 55 m against one of 5 is one domain and one purpose, and no comparison. */
const MOST_APART = 4;

/** Same domain, same purpose as far as both say, and driven the same way where both say. */
function sameKind(a: Drone, b: Drone): boolean {
  if (a.domain !== b.domain || !a.scope || a.scope !== b.scope) return false;
  if ((a.systemClass ?? "") !== (b.systemClass ?? "")) return false;
  return !a.propulsionId || !b.propulsionId || a.propulsionId === b.propulsionId;
}

const MIN_IN_COMMON = 2;

/** Suggestions for the whole catalogue, a few of each kind, each system in one of them. */
export function suggestedPairs(catalog: readonly Drone[], each = 3): SuggestedPair[] {
  const used = new Set<string>();
  const take = (pairs: SuggestedPair[]) => {
    const out: SuggestedPair[] = [];
    for (const p of pairs.sort((x, y) => y.basis - x.basis)) {
      if (out.length === each) break;
      if (used.has(p.a.id) || used.has(p.b.id)) continue;
      used.add(p.a.id).add(p.b.id);
      out.push(p);
    }
    return out;
  };
  const counters: SuggestedPair[] = [];
  const fielded = catalog.filter(
    (d) => ewEmitters(d).some((e) => e.freqMHz) || isKineticDefender(d),
  );
  for (const b of fielded)
    for (const a of catalog) {
      if (a.id === b.id || a.scope === "counter_uas") continue;
      const basis = answers(a, b);
      if (basis) counters.push({ a, b, why: "counters", basis });
    }
  const byId = new Map(catalog.map((d) => [d.id, d]));
  for (const [id, b] of firstCounterparts(catalog)) {
    const a = byId.get(id)!;
    const basis = confirmed(a, b).length;
    if (basis) counters.push({ a, b, why: "counters", basis });
  }
  const same: SuggestedPair[] = [];
  const sure = catalog
    .filter((d) => d.scope && evidenceOf(d).confirmed >= MIN_IN_COMMON)
    .sort((x, y) => evidenceOf(y).confirmed - evidenceOf(x).confirmed)
    // The best known are enough to find a few good pairs, and the work grows with the square.
    .slice(0, 60);
  for (const [i, a] of sure.entries())
    for (const b of sure.slice(i + 1)) {
      if (!sameKind(a, b) || familyRoot(a, catalog).id === familyRoot(b, catalog).id) continue;
      const common = confirmed(a, b);
      if (common.some((r) => r.difference!.more > MOST_APART)) continue;
      const basis = common.length;
      if (basis >= MIN_IN_COMMON) same.push({ a, b, why: "same_kind", basis });
    }
  return [...take(counters), ...take(same)];
}

/**
 * What to compare one system with: a counterpart the catalogue records and the page has an answer
 * for, else the system with the most to compare it by, else the recorded one, else any other.
 */
export function suggestedFor(a: Drone, catalog: readonly Drone[]): Drone | undefined {
  const recorded = resolveRelations(a, catalog).flatMap((e) =>
    e.kind === "counterpart_to" && e.target ? [e.target] : [],
  );
  const telling = recorded.find(
    (b) => compareSystems(a, b).shared.some((r) => r.difference) || answers(a, b) || answers(b, a),
  );
  if (telling) return telling;
  let best: { d: Drone; score: number } | undefined;
  for (const d of catalog) {
    if (d.id === a.id || !d.specs.length) continue;
    const c = compareSystems(a, d).shared.filter((r) => r.difference);
    const score =
      c.length * 2 +
      c.filter((r) => r.a.confirmed && r.b.confirmed).length * 3 +
      (sameKind(a, d) ? 2 : 0) +
      (a.domain === d.domain ? 1 : 0);
    if (c.length && score > (best?.score ?? 0)) best = { d, score };
  }
  return best?.d ?? recorded[0] ?? catalog.find((d) => d.id !== a.id);
}
