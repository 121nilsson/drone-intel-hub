import type { CandidateRepository, DispatchRepository } from "@/shared/contracts/repository";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  recordAutonomyEvent,
  type AutonomyEventInput,
} from "@/shared/infra/autonomy/ledger.server";
import { MAX_DEGRADED_REREADS, requeueDegraded } from "@/shared/infra/ingest/requeue";

/**
 * The sync's step that heals a fallback reading: a post that was read while a model it was owed
 * did not answer is handed back to the queue, so the next tick reads it whole.
 *
 *  - Switch: `degraded_reread`, read here at call time. Off: nothing is handed back.
 *  - Gate: the mark `RawDispatch.degradedRead`, written by processPending from the pipeline's own
 *    record of which tier fell back; for a reading filed before the mark existed, the same note in
 *    its candidate. No model and no person says which posts qualify.
 *  - Record: one `degraded_read_requeued` event per run that handed something back, with each
 *    post's mark as it stood. The new reading replaces the earlier one as any re-analysis does;
 *    what it then merges or promotes writes its own reversible events, as for any post.
 *  - Brake: `limit` a run, a wait that grows (1, 4, 16, 64 h) and MAX_DEGRADED_REREADS per post;
 *    while providers are out the post stays pending and nothing is filed.
 *
 * Returns how many posts were handed back.
 */
export async function rereadDegraded(
  dispatches: DispatchRepository,
  candidates: Pick<CandidateRepository, "list">,
  limit: number,
  opts: {
    now?: number;
    record?: (event: AutonomyEventInput) => Promise<unknown>;
  } = {},
): Promise<number> {
  if (!autonomySwitchEnabled("degraded_reread")) return 0;
  const requeued = requeueDegraded(dispatches, limit, opts.now ?? Date.now(), candidates.list());
  if (!requeued.length) return 0;
  await (opts.record ?? recordAutonomyEvent)({
    action: "degraded_read_requeued",
    actor: "sources:sync",
    actorKind: "system",
    targetCollection: "dispatches",
    targetId: "queue",
    category: "sources:reread",
    before: { posts: requeued },
    after: { requeued: requeued.length, maxRereads: MAX_DEGRADED_REREADS },
    reason: `${requeued.length} post(s) read without a model they were owed are queued to be read again`,
    // Nothing to take back here. The new reading replaces the post's earlier machine claims and
    // open candidates once it succeeds, as the stale re-read does (an analyst's review and a
    // resolved or promoted candidate keep their place); what it merges or promotes writes its
    // own events with their own undo.
    reversible: false,
  });
  return requeued.length;
}
