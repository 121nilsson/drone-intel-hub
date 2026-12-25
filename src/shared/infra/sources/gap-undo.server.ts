import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readGapSearched } from "@/entities/drone/collection-gaps";
import { undoMerges } from "@/shared/infra/ingest/undo-merge";
import { stageReanalysis, supersedeCandidates } from "@/shared/infra/ingest/retraction";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalCandidateRepository,
  LocalDispatchRepository,
  LocalDroneRepository,
  LocalProcurementRepository,
} from "@/shared/infra/storage/local-repository";
import { GAP_CATEGORY } from "./gap-collection.server";

/**
 * The owner's undo of one search, from its Ledger row. What each page it stored gave the catalogue is
 * taken back: what a merge recorded that it added (`undoMerges`: a maker, an operator, an alias), then
 * what carries the page's id, as a re-analysis takes back an earlier reading (claims, activity,
 * events, parts, payloads, sensors), its contracts and its waiting candidates. The page is set aside
 * with its text gone: its address stays, so no search stores it again. The target rests for 60 days
 * from the search (`gapMemory`).
 *
 * What stays: an entry a page created, since another report may have been filed there, and what the
 * sync filed on an entry it already knew without a record of where it came from (a maker, an operator,
 * a radio link).
 */
export async function undoGapSearch(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const refuse = (reason: string) => ({ withdrawn: false, reason });
  const services = serverServices();
  const find = async () =>
    (await services.ledger.page({ actions: ["gap_searched"], target: targetId, limit: 1 }))
      .events[0];
  const event = await find();
  if (!event || event.targetId !== targetId) return refuse("no such search");
  if (event.reversedBy) return refuse("it is already taken back");
  const search = readGapSearched(event.after);
  if (!search?.stored.length) return refuse("it stored nothing");

  const store = await services.backend.documents();
  const dispatches = new LocalDispatchRepository();
  const drones = new LocalDroneRepository();
  const candidates = new LocalCandidateRepository();
  const procurements = new LocalProcurementRepository();
  const all = [drones, candidates, procurements, dispatches];
  await Promise.all(all.map((r) => r.attach(store)));
  // The repository holds the newest posts only, and a search may be older than they are.
  await dispatches.preload(search.stored);
  const pages = search.stored.map((id) => dispatches.list().find((d) => d.id === id));
  if (pages.some((p) => !p)) return refuse("one of its pages could not be read, try again");
  // The sync may be reading it: what it files would land after the undo.
  if (pages.some((p) => p!.status === "pending" || p!.reanalyze))
    return refuse("one of its pages waits to be read, try again when it has been");
  const failures: string[] = [];
  const stops = all.map((r) => r.onStorageError((message) => failures.push(message)));
  try {
    for (const post of pages as RawDispatch[]) {
      const id = post.id;
      const readings = candidates.list().filter((c) => c.dispatchId === id);
      const ids = new Set(readings.map((c) => c.id));
      const filedOn = new Set(readings.flatMap((c) => (c.resolvedInto ? [c.resolvedInto] : [])));
      // Before the readings go: the record of what a merge added is matched to them.
      const queue = [...candidates.list()];
      const without = (d: Drone) => undoMerges(d, ids, queue) ?? d;
      for (const d of drones.list())
        if (without(d) !== d) await drones.confirmed.edit(d.id, without);
      await stageReanalysis(post, drones, filedOn).commit();
      supersedeCandidates(post, [], { candidates });
      for (const p of procurements.list()) if (p.sourceId === id) procurements.remove(p.id);
      dispatches.update(id, {
        status: "irrelevant",
        text: "",
        droneIds: [],
        reanalyze: false,
        processedAt: new Date().toISOString(),
      });
    }
    await Promise.all(all.map((r) => r.flush()));
  } catch (e) {
    failures.push((e as Error).message);
  } finally {
    for (const stop of stops) stop();
  }
  if (failures.length) return refuse(`not everything was taken back, try again: ${failures[0]}`);
  if ((await find())?.reversedBy) return refuse("it is already taken back");
  const recorded = await recordAutonomyEvent({
    action: "gap_search_undone",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "dispatches",
    targetId,
    category: GAP_CATEGORY,
    before: { stored: search.stored },
    after: null,
    reason: `the owner took back the search "${search.query}": ${pages.length} page(s) set aside with what they gave the catalogue, and ${search.name} is not searched for this again for 60 days from the search`,
    reversible: false,
  });
  if (!recorded)
    return refuse("the pages are taken back, but the ledger did not record it, try again");
  return { withdrawn: true, reason: "taken back" };
}
