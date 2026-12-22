import type { TriageReport } from "@/shared/infra/ingest/auto-triage";
import type { CatalogDecision } from "@/shared/infra/ingest/ingest-reports";
import { repairLedgerEntry, type CatalogRepairReport } from "@/shared/infra/ingest/repair-catalog";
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

/**
 * One event for what the catalogue repair wrote in a sync (never for a preview): the counts per
 * kind of change, the entries it touched, and in `before` the counterpart links, payload
 * observations and starting data's outlets and dates it took out, whole. Nothing is written for a run that changed nothing, which is
 * every run once a rule has healed what it covers. Origin fills keep their own event each
 * (`origin_auto_applied`), because each is an identity decision with a marker and a withdrawal.
 *
 * The way back is from this event, on its Ledger row (features/autonomy/repair-removed.tsx): a
 * counterpart link put back is the analyst's relation, and a payload observation or a label put back
 * is marked kept, and the repair leaves them from then on. `CATALOG_REPAIR=preview` stops the repair from
 * writing at all. The other kinds re-read or move a figure and keep no copy: they are undone by
 * the rule that made them, not from here.
 */
export async function recordCatalogRepair(report: CatalogRepairReport): Promise<void> {
  const entry = repairLedgerEntry(report);
  if (!entry) return;
  await recordAutonomyEvent({
    action: "catalog_repaired",
    actor: "catalog-repair",
    actorKind: "system",
    targetCollection: "drones",
    targetId: "catalogue",
    category: "catalog-repair",
    before: entry.before,
    after: entry.after,
    reason: entry.reason,
    reversible: true,
  });
}
