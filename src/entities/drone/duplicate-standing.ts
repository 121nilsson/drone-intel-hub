import { duplicateGroups, type DuplicateGroup } from "./duplicates";
import {
  chooseKeeper,
  mergeCandidates,
  mergeGate,
  needsSupport,
  type MergeDecision,
} from "./merge-gate";
import type { Drone } from "./types";

/**
 * Where every suggested pair stands, on what the catalogue alone says: the one answer the
 * duplicates panel shows and the identity jury reads. Pure; the reports are not read here (the merge
 * loop reads them, for the pairs that need it), so `undecided` means "the loop has to read the
 * reports, or nobody has judged it", never "unknown".
 *
 * - `merge_ready`: the merge gate passes on the catalogue alone; the next identity run merges it.
 * - `kept_apart`: a block the reports cannot lift (`needsSupport` is false and the gate refuses):
 *   a family and its variant, a relation, a mark of different systems, an analyst's rejection...
 * - `undecided`: no reason yet, or only a block that two sources equating the names would lift.
 */
export type DuplicateStanding = "merge_ready" | "kept_apart" | "undecided";

export interface DuplicatePairStanding {
  a: Drone;
  b: Drone;
  keepId: string;
  donorId: string;
  standing: DuplicateStanding;
  decision: MergeDecision;
  /** Where the pair came from (`MergePair.sources`). */
  sources: string[];
  /** One line for the analyst: why the pair is ready, apart, or what an undecided one lacks. */
  reason: string;
}

function undecidedReason(keep: Drone, donor: Drone, decision: MergeDecision): string {
  if (decision.blocks.length)
    return `${decision.blocks.join("; ")}; two independent reports stating the names equivalent would settle it`;
  const [x, y] = [keep.origin, donor.origin];
  const known = (o: string) => !!o && o !== "??";
  if (known(x) && known(y) && x.toUpperCase() !== y.toUpperCase())
    return `the origins differ (${x}, ${y}), so a shared name is not enough; it needs two independent reports stating the names equivalent`;
  return "no reason from the catalogue alone; it needs two independent reports stating the names equivalent";
}

export function duplicateStanding(
  view: readonly Drone[],
  stored: readonly Drone[],
  opts: { now?: number } = {},
): DuplicatePairStanding[] {
  const ctx = { stored, ...(opts.now !== undefined ? { now: opts.now } : {}) };
  return mergeCandidates(view).map((pair) => {
    const { keep, donor } = chooseKeeper(pair.a, pair.b);
    const decision = mergeGate(keep, donor, ctx);
    const standing: DuplicateStanding = decision.pass
      ? "merge_ready"
      : needsSupport(keep, donor, ctx)
        ? "undecided"
        : "kept_apart";
    const reason =
      standing === "merge_ready"
        ? decision.reasons.join("; ")
        : standing === "kept_apart"
          ? decision.blocks.join("; ")
          : undecidedReason(keep, donor, decision);
    return {
      a: pair.a,
      b: pair.b,
      keepId: keep.id,
      donorId: donor.id,
      standing,
      decision,
      sources: pair.sources,
      reason,
    };
  });
}

export interface DuplicateGroupStanding {
  group: DuplicateGroup;
  /** The group's pairs that are still open (`merge_ready` or `undecided`). */
  pairs: DuplicatePairStanding[];
}

/**
 * The panel's content: the groups with at least one open pair (the headline count), and every pair
 * kept apart with its reason, so nothing leaves the page unexplained. A group whose pairs are all
 * kept apart is not a possible duplicate and is not in `open`.
 */
export function duplicateGroupStandings(
  view: readonly Drone[],
  stored: readonly Drone[],
  opts: { now?: number } = {},
): { open: DuplicateGroupStanding[]; keptApart: DuplicatePairStanding[] } {
  const pairs = duplicateStanding(view, stored, opts);
  const inGroup = (g: DuplicateGroup, p: DuplicatePairStanding) =>
    g.ids.includes(p.a.id) && g.ids.includes(p.b.id);
  const open: DuplicateGroupStanding[] = [];
  const apart = new Map<string, DuplicatePairStanding>();
  for (const group of duplicateGroups(view)) {
    const own = pairs.filter((p) => inGroup(group, p));
    for (const p of own)
      if (p.standing === "kept_apart") apart.set([p.a.id, p.b.id].sort().join("|"), p);
    const live = own.filter((p) => p.standing !== "kept_apart");
    // A group with no candidate pair at all (cannot happen: every pair of a group is one) stays
    // visible rather than dropping out unexplained.
    if (live.length || !own.length) open.push({ group, pairs: live });
  }
  return { open, keptApart: [...apart.values()] };
}
