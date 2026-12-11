import type { TriageReport } from "@/shared/infra/ingest/auto-triage";
import type { CatalogDecision } from "@/shared/infra/ingest/ingest-reports";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";

/**
 * The ledger side of the pipeline's own catalogue decisions: a report merged into a system, a new
 * system added. Merges and promotions change the catalogue, so each is kept; discards change
 * nothing and stay on the candidate row (`resolvedBy`, `quality.decision`, `agedOut`), which is
 * their record. What the Queue's rules set aside or released in one sync is one event with the
 * counts (`recordQueueDrain`), so a run that clears hundreds of candidates shows in the ledger.
 *
 * A promotion can be removed as one entry. A merge is undone by reading its post again
 * (`requeueForReanalysis`): that retracts the post's machine claims, keeps analyst reviews, and
 * files the figures by the catalogue as it is then. The split loop does exactly that for the posts
 * filed through a name it splits off. Without a known post there is nothing to re-read, so such a
 * merge says it is not reversible.
 */
export async function recordCatalogDecisions(decisions: readonly CatalogDecision[]): Promise<void> {
  for (const d of decisions) {
    const promoted = d.kind === "promoted";
    await recordAutonomyEvent({
      action: promoted ? "candidate_auto_promoted" : "candidate_auto_merged",
      actor: d.by,
      actorKind: "system",
      targetCollection: "drones",
      targetId: d.droneId,
      category: d.by,
      before: { candidateId: d.candidateId },
      after: {
        droneId: d.droneId,
        ...(d.candidateIds ? { candidateIds: d.candidateIds } : {}),
        ...(d.dispatchId ? { dispatchId: d.dispatchId } : {}),
        ...(d.droneIds ? { droneIds: d.droneIds } : {}),
        source: d.source,
      },
      reason: promoted
        ? `${d.droneName}: added as a new system by ${d.by}`
        : `${d.droneName}: report merged by ${d.by}`,
      confidence: d.confidence,
      reversible: promoted || !!d.dispatchId,
    });
  }
}

/**
 * One event for what the Queue's rules did in a sync without changing the catalogue: candidates
 * discarded by age (by reason), matches released as new names, names matched to an entry, posts
 * handed back. Nothing is written for a sync that did none of it. The way back is on the Queue
 * page ("Set aside by the system", "Return to queue"); an uncorroborated name also comes back by
 * itself when another outlet reports it.
 */
export async function recordQueueDrain(t: TriageReport): Promise<void> {
  const released = t.adjudicatedReleased + t.secondReleased + t.danglingReleased;
  if (!t.agedOut && !released && !t.nameMatched && !t.handedBack) return;
  const parts = [
    t.agedOut ? `${t.agedOut} set aside by age` : "",
    released ? `${released} match(es) released as new names` : "",
    t.nameMatched ? `${t.nameMatched} matched by name to an entry` : "",
    t.handedBack ? `${t.handedBack} post(s) handed back for analysis` : "",
  ].filter(Boolean);
  await recordAutonomyEvent({
    action: "queue_set_aside",
    actor: "triage:rules",
    actorKind: "system",
    targetCollection: "candidates",
    targetId: "queue",
    category: "triage:rules",
    after: {
      agedOut: t.agedOut,
      agedOutBy: t.agedOutBy,
      released: {
        deepModel: t.adjudicatedReleased,
        secondModel: t.secondReleased,
        entryGone: t.danglingReleased,
      },
      nameMatched: t.nameMatched,
      handedBack: t.handedBack,
    },
    reason: `Queue: ${parts.join(", ")}`,
    reversible: true,
  });
}
