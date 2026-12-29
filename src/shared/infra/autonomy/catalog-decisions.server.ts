import type { Candidate } from "@/entities/drone/types";
import { factKeys, without } from "@/entities/drone/intake-record";
import { DocumentConflictError, type ServerDocumentStore } from "@/shared/contracts/store";
import { takenBack, undoMerges } from "@/shared/infra/ingest/undo-merge";
import { serverServices } from "@/shared/infra/server-services.server";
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
 * A promotion can be removed as one entry. A merge from the queue is taken back from its Ledger row
 * (`takeBackMerge`), by the record of what it added. A merge the pipeline made at analysis, and one
 * from before that record, holds none and says it is not reversible: reading the post again only
 * replaces its figures and events, and leaves operators, aliases and payloads where they are.
 */
export async function recordCatalogDecisions(decisions: readonly CatalogDecision[]): Promise<void> {
  for (const d of decisions) {
    const promoted = d.kind === "promoted";
    const undoable = !promoted && !!d.readings?.length;
    await recordAutonomyEvent({
      action: promoted ? "candidate_auto_promoted" : "candidate_auto_merged",
      actor: d.by,
      actorKind: "system",
      targetCollection: "drones",
      // An entry gains many reports, so a row that can be taken back names which one it is.
      targetId: undoable ? `${d.droneId}/${d.candidateId}` : d.droneId,
      category: d.by,
      before: { candidateId: d.candidateId },
      after: {
        droneId: d.droneId,
        ...(d.candidateIds ? { candidateIds: d.candidateIds } : {}),
        ...(d.dispatchId ? { dispatchId: d.dispatchId } : {}),
        ...(undoable ? { readings: d.readings } : {}),
        ...(d.droneIds ? { droneIds: d.droneIds } : {}),
        source: d.source,
      },
      reason: promoted
        ? `${d.droneName}: added as a new system by ${d.by}`
        : // Which report it was: the undo on the row is about that one.
          `${d.droneName}: report merged by ${d.by}${undoable ? `, from ${d.source}` : ""}`,
      confidence: d.confidence,
      reversible: promoted || undoable,
    });
  }
}

/**
 * The owner takes a merge from the queue back: the entry loses what those readings put there and
 * nothing else states, and they wait in the queue again, refused as this entry (undo-merge.ts).
 * The entry is written first, at the revision read here, so a refusal has changed nothing; a
 * second call finishes one that stopped before the readings were back or the event was written.
 */
export async function takeBackMerge(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const refuse = (reason: string) => ({ withdrawn: false, reason });
  const services = serverServices();
  const mergeEvent = async () =>
    (
      await services.ledger.page({
        actions: ["candidate_auto_merged"],
        target: targetId,
        limit: 1,
      })
    ).events[0];
  const event = await mergeEvent();
  if (!event || event.targetId !== targetId) return refuse("no such merge");
  if (event.reversedBy) return refuse("it is already taken back");
  if (!event.reversible) return refuse("what it added was not recorded");
  const [droneId, candidateId] = targetId.split("/") as [string, string];
  const grouped = (event.after as { candidateIds?: string[] } | undefined)?.candidateIds;
  const ids = new Set(grouped ?? [candidateId]);

  const store = await services.backend.documents();
  const [row] = await store.loadByIds("drones", [droneId]);
  if (!row) return refuse("the entry is gone");
  const candidates = ((await store.load("candidates")) ?? []).map((v) => v.doc);
  const entry = undoMerges(row.doc, ids, candidates);
  const readings = candidates.filter((c) => ids.has(c.id) && isMergedInto(c, droneId));
  const returned = candidates.filter(
    (c) => ids.has(c.id) && c.refusedBy === "analyst" && c.refusedEntryId === droneId,
  );
  if (!entry && !readings.length && !returned.length)
    return refuse("nothing of it is left in the entry");
  const at = new Date().toISOString();
  if (entry) {
    try {
      await store.put("drones", { ...entry, updatedAt: at }, row.rev);
    } catch (e) {
      if (e instanceof DocumentConflictError)
        return refuse("the entry changed since it was read, try again");
      throw e;
    }
  }
  for (const c of readings)
    await putBack(store, c.id, droneId, (fresh) => takenBack(fresh, row.doc, at));
  // A second click or another tab may have finished the same one meanwhile: one event is enough.
  if ((await mergeEvent())?.reversedBy) return refuse("it is already taken back");
  const taken = entry ? [...without(factKeys(row.doc), factKeys(entry))] : [];
  const back = [...returned, ...readings].map((c) => c.id);
  const recorded = await recordAutonomyEvent({
    action: "candidate_merge_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "drones",
    targetId,
    category: event.category ?? null,
    before: { droneId, taken },
    after: { returnedToQueue: back },
    reason:
      `${row.doc.name}: the owner took the merged report back; ${taken.length} fact(s) taken out, ` +
      (back.length
        ? "and it is not filed here again."
        : "and its post has been read again since, so a newer reading may stand."),
    reversible: false,
  });
  // The event is what counts the error against the loop, so its loss is said and can be retried.
  if (!recorded)
    return refuse("the report is out of the entry, but the ledger did not record it, try again");
  return { withdrawn: true, reason: "taken back" };
}

const isMergedInto = (c: Candidate, droneId: string) =>
  c.status === "merged" && c.resolvedInto === droneId;

/** The entry is written by now, so a reading another writer touched is read again, not given up. */
async function putBack(
  store: ServerDocumentStore,
  id: string,
  droneId: string,
  apply: (fresh: Candidate) => Candidate,
): Promise<void> {
  for (let tries = 3; ; tries--) {
    const [row] = await store.loadByIds("candidates", [id]);
    if (!row || !isMergedInto(row.doc, droneId)) return;
    try {
      await store.put("candidates", apply(row.doc), row.rev);
      return;
    } catch (e) {
      if (!(e instanceof DocumentConflictError) || tries <= 1) throw e;
    }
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
 * observations, misread engines, operators that were a guess or a misreading and starting data's outlets and dates it took out, whole, and the events whose date it changed as
 * they were. Nothing is written for a run that changed nothing, which is
 * every run once a rule has healed what it covers. Origin fills keep their own event each
 * (`origin_auto_applied`), because each is an identity decision with a marker and a withdrawal.
 *
 * The way back is from this event, on its Ledger row (features/autonomy/repair-removed.tsx): a
 * counterpart link put back is the analyst's relation, and a payload observation, a part, an operator, a
 * label or an event date put back is marked, and the repair leaves them from then on. So are the systems a
 * deal was filed under before the run took it off them (entities/procurement/linking.ts). A figure the run put back
 * (reread-restore.ts) is listed in `after` and rejected from the same row as the analyst's verdict:
 * the rejected claim stays, which is what stops a later run from putting it back. `CATALOG_REPAIR=preview` stops the repair from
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
