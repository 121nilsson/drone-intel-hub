import type { Drone } from "@/entities/drone/types";
import type { AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";

/** The ledger category of the duplicate jury's "two systems" marks. */
export const DISTINCT_AUTO_CATEGORY = "distinct:auto";

/** One pair, one ledger target: the sorted ids, so a withdrawal pairs with the mark it takes back. */
export const distinctTarget = (a: string, b: string) => (a < b ? `${a}/${b}` : `${b}/${a}`);

/**
 * The ledger event for a "two systems" mark taken back. Shared by the duplicate jury's own check,
 * the nightly invariants and the AI brake (through withdraw-decision.server.ts), so the mark is
 * withdrawn one way whoever asks.
 */
export function distinctWithdrawnEvent(args: {
  a: Drone;
  b: Drone;
  actor: string;
  reason: string;
}): AutonomyEventInput {
  return {
    action: "duplicate_distinct_withdrawn",
    actor: args.actor,
    actorKind: "system",
    targetCollection: "drones",
    targetId: distinctTarget(args.a.id, args.b.id),
    category: DISTINCT_AUTO_CATEGORY,
    before: {
      marks: [...(args.a.distinctAuto ?? []), ...(args.b.distinctAuto ?? [])].filter(
        (m) => m.with === args.a.id || m.with === args.b.id,
      ),
    },
    after: {},
    reason: args.reason,
    reversible: true,
  };
}
