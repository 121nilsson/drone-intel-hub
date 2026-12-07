import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import type { CatalogOp } from "@/shared/contracts/catalog-action-repo";
import type { Drone } from "@/entities/drone/types";

/**
 * The decisions behind the catalogue action journal, as pure functions of what is stored now.
 * Nothing here reads or writes; catalog-actions.server.ts feeds them the current revisions and
 * does what they say. Keeping the choice apart is what lets a crash, a partial write, a double
 * undo and a conflicting edit each be tested without a database.
 */

/** A target as stored now: its revision and document, or null when absent. */
export type Stored = { rev: number; doc: Drone } | null;

export const targetKey = (t: { collection: string; id: string }) => `${t.collection}/${t.id}`;

const sameDoc = (a: Drone | null, b: Drone | null) =>
  a === b || (!!a && !!b && canonicalJsonStringify(a) === canonicalJsonStringify(b));

/** Where one forward op stands against the stored state. */
export type OpState = "pending" | "applied" | "diverged";

export function forwardOpState(op: CatalogOp, stored: Stored): OpState {
  // Applied wins over pending: an op that sets the document it already finds is done.
  if (sameDoc(op.doc, stored?.doc ?? null)) return "applied";
  const revision = stored ? stored.rev : null;
  return revision === op.expectedRevision ? "pending" : "diverged";
}

export type IntentDecision =
  /** The whole forward state is present: record it as applied, at these revisions. */
  | { do: "mark_applied"; left: Record<string, number | null> }
  /** Nothing was written: close it as failed. */
  | { do: "mark_failed"; restore: [] }
  /** Part was written: put the earlier documents back for these ops, then close it as failed. */
  | { do: "roll_back"; restore: { op: CatalogOp; expectedRevision: number | null }[] };

/**
 * What to do with an action that is still `intent`: a crash happened somewhere between the intent
 * and the end of the writes. `forward` and `inverse` are index-aligned (same targets, same order).
 * An op whose document someone else has since changed is left alone, never overwritten.
 */
export function decideIntent(
  forward: readonly CatalogOp[],
  inverse: readonly CatalogOp[],
  stored: readonly Stored[],
): IntentDecision {
  const states = forward.map((op, i) => forwardOpState(op, stored[i] ?? null));
  if (states.every((s) => s === "applied")) {
    const left: Record<string, number | null> = {};
    forward.forEach((op, i) => {
      left[targetKey(op)] = stored[i]?.rev ?? null;
    });
    return { do: "mark_applied", left };
  }
  const restore = forward.flatMap((_, i) => {
    const back = inverse[i];
    // An op that is also "applied" only because it sets what was there already needs no restore.
    if (states[i] !== "applied" || !back || sameDoc(back.doc, stored[i]?.doc ?? null)) return [];
    return [{ op: back, expectedRevision: stored[i]?.rev ?? null }];
  });
  return restore.length ? { do: "roll_back", restore } : { do: "mark_failed", restore: [] };
}

export type RevertDecision =
  | { do: "noop" }
  | { do: "refuse"; reason: string }
  | { do: "conflict"; targets: string[] }
  | { do: "apply"; ops: { op: CatalogOp; expectedRevision: number | null }[] };

/**
 * Whether an applied action may be undone now. Each target must still be at the revision the
 * action left it; one that moved on is a conflict and nothing is written.
 */
export function decideRevert(
  status: string,
  left: Record<string, number | null> | undefined,
  inverse: readonly CatalogOp[],
  stored: readonly Stored[],
): RevertDecision {
  if (status === "reverted") return { do: "noop" };
  if (status !== "applied") return { do: "refuse", reason: `the action is ${status}, not applied` };
  if (!left) return { do: "refuse", reason: "the action did not record the revisions it left" };
  const moved = inverse.filter((op, i) => {
    const key = targetKey(op);
    return !(key in left) || (stored[i]?.rev ?? null) !== left[key];
  });
  if (moved.length) return { do: "conflict", targets: moved.map(targetKey) };
  return {
    do: "apply",
    ops: inverse.map((op, i) => ({ op, expectedRevision: stored[i]?.rev ?? null })),
  };
}
