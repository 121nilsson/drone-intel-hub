import type { CatalogDecision } from "@/shared/infra/ingest/ingest-reports";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";

/**
 * The ledger side of the pipeline's own catalogue decisions: a report merged into a system, a new
 * system added. Merges and promotions change the catalogue, so each is kept; discards change
 * nothing and stay on the candidate row (`resolvedBy`, `quality.decision`), which is their record.
 *
 * A promotion can be removed as one entry. A merge cannot be undone as one step - its claims carry
 * their source and are rejected one by one - so it says it is not reversible.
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
      reversible: promoted,
    });
  }
}
