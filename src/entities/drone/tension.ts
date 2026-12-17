import { catalogInvariants } from "./catalog-invariants";
import { consensus } from "./consensus";
import { duplicateGroups } from "./duplicates";
import { originProposal } from "./origin-audit";
import type { Drone } from "./types";

/**
 * Where the catalogue disagrees with itself most (docs/self-healing-identity-plan.md, section 7).
 * A deterministic score per entry from signals the catalogue already computes, with the reasons
 * that made it, so the loops that need candidates (the AI review, the merge loop, the relation
 * loop) start where the inconsistency is and not where the list happens to start. It decides
 * nothing: an entry with tension is only read sooner.
 *
 * Pure. `stored` is the stored documents, `view` the catalogue readers see
 * (`catalogueView(stored)`); a merged donor is not an entry, its signals count for the entry it was
 * merged into.
 */

export type TensionSignal =
  | "duplicate_group"
  | "alias_conflict"
  | "disputed_consensus"
  | "origin_dispute"
  | "same_as_unread"
  | "phonetic_twin";

/** Weights are code, not data: a signal worth more is one edit and a test. */
export const TENSION_WEIGHTS: Readonly<Record<TensionSignal, number>> = {
  duplicate_group: 3,
  alias_conflict: 2,
  disputed_consensus: 1,
  origin_dispute: 3,
  same_as_unread: 3,
  phonetic_twin: 2,
};

/** How many times one signal counts for one entry, so a long list does not drown the rest. */
export const TENSION_REPEAT_CAP: Readonly<Partial<Record<TensionSignal, number>>> = {
  alias_conflict: 3,
  disputed_consensus: 3,
  same_as_unread: 2,
};

export interface TensionReason {
  signal: TensionSignal;
  weight: number;
  detail: string;
}

export interface TensionEntry {
  /** The view entry. */
  entry: Drone;
  score: number;
  reasons: TensionReason[];
}

export function tensionQueue(stored: readonly Drone[], view: readonly Drone[]): TensionEntry[] {
  const entryOf = new Map<string, Drone>();
  for (const v of view) for (const id of v.viewOf ?? [v.id]) entryOf.set(id, v);
  const byEntry = new Map<string, TensionReason[]>();
  const add = (target: Drone | undefined, signal: TensionSignal, detail: string) => {
    if (!target) return;
    const list = byEntry.get(target.id) ?? [];
    const cap = TENSION_REPEAT_CAP[signal] ?? 1;
    if (list.filter((r) => r.signal === signal).length >= cap) return;
    list.push({ signal, weight: TENSION_WEIGHTS[signal], detail });
    byEntry.set(target.id, list);
  };

  for (const g of duplicateGroups(view))
    for (const d of g.drones)
      add(
        d,
        "duplicate_group",
        `in a group of ${g.drones.length} possible duplicates: ${g.reasons[0] ?? g.name}`,
      );

  const rejected = (a: Drone, b: Drone) =>
    [a, b].some((x, i) => {
      const other = i === 0 ? b : a;
      const ids = new Set(other.viewOf ?? [other.id]);
      return (
        (x.mergeReview?.verdict === "rejected" && ids.has(x.mergeReview.with)) ||
        (x.distinctFrom ?? []).some((id) => ids.has(id))
      );
    });

  for (const d of stored) {
    const mine = entryOf.get(d.id);
    for (const c of d.aliasClaims ?? [])
      if (c.status === "candidate" && !c.review && c.conflictWithDroneIds?.length)
        add(
          mine,
          "alias_conflict",
          `"${c.alias}" is also the name of ${c.conflictWithDroneIds
            .map((id) => entryOf.get(id)?.name ?? id)
            .join(", ")}`,
        );
    const proposal = originProposal(d);
    if (proposal?.kind === "change")
      add(
        mine,
        "origin_dispute",
        `${proposal.support} of ${proposal.total} independent sources say ${proposal.country}, not ${d.origin}`,
      );
    for (const r of d.identityReview?.relations ?? []) {
      if (r.kind !== "same_as" || !r.otherId) continue;
      const other = entryOf.get(r.otherId);
      // Already one entry (a merge applied), or a pair someone refused: nothing left to read.
      if (!mine || !other || mine === other || rejected(mine, other)) continue;
      add(mine, "same_as_unread", `a review proposed that it is the same system as ${other.name}`);
      add(other, "same_as_unread", `a review of ${mine.name} proposed that it is this system`);
    }
  }

  for (const v of view) {
    const disputed = v.specs.filter((s) => consensus(s).disputed);
    for (const s of disputed) add(v, "disputed_consensus", `${s.label || s.key} is disputed`);
  }

  // The invariants already name phonetic twins and an origin no report gives; reuse, not repeat.
  for (const violation of catalogInvariants(stored, view)) {
    if (violation.invariant === "phonetic_twin")
      for (const id of violation.targets) add(entryOf.get(id), "phonetic_twin", violation.detail);
    else if (violation.invariant === "origin_unsupported")
      for (const id of violation.targets) add(entryOf.get(id), "origin_dispute", violation.detail);
  }

  return view
    .flatMap((entry): TensionEntry[] => {
      const reasons = byEntry.get(entry.id) ?? [];
      const score = reasons.reduce((n, r) => n + r.weight, 0);
      return score > 0 ? [{ entry, score, reasons }] : [];
    })
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
}

/**
 * Score by id for a loop to sort with, under the entry's id and under every stored id behind it,
 * so a caller holding a stored document or a view entry reads the same number.
 */
export function tensionScores(queue: readonly TensionEntry[]): Map<string, number> {
  const scores = new Map<string, number>();
  for (const q of queue) for (const id of q.entry.viewOf ?? [q.entry.id]) scores.set(id, q.score);
  for (const q of queue) scores.set(q.entry.id, q.score);
  return scores;
}
