import type { RawDispatch } from "@/entities/dispatch/types";
import { needsHeadline } from "@/entities/procurement/linking";
import type {
  DispatchRepository,
  DroneRepository,
  ProcurementRepository,
} from "@/shared/contracts/repository";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { linkContext } from "./repair-catalog";

/**
 * The posts whose headline decides a stored deal's links, for those the sync's own window has not
 * got. It holds the 3,000 newest of 24,262 posts, so on 2026-12-29 the posts of 946 of 1,082 deals
 * were missing and the repair left those deals alone: a deal whose quote names no system is only
 * taken off one when its headline can be read. A week-old Raytheon contract stayed under F-35A.
 */
export async function postsOfDeals(
  repos: {
    drones: Pick<DroneRepository, "list">;
    procurements: Pick<ProcurementRepository, "list">;
    dispatches: Pick<DispatchRepository, "list">;
  },
  store: Pick<ServerDocumentStore, "loadByIds">,
): Promise<RawDispatch[]> {
  const here = new Set(repos.dispatches.list().map((p) => p.id));
  const away = repos.procurements.list().filter((p) => p.sourceId && !here.has(p.sourceId));
  if (!away.length) return [];
  const ctx = linkContext(repos.drones, undefined);
  const ids = new Set(away.filter((p) => needsHeadline(p, ctx)).map((p) => p.sourceId!));
  return ids.size ? (await store.loadByIds("dispatches", [...ids])).map((v) => v.doc) : [];
}
