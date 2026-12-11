import { restoredByAnalyst } from "@/entities/drone/entry-retirement";
import type { Drone } from "@/entities/drone/types";
import type { CatalogDeps } from "./shared";

/**
 * See CatalogMutations.restoreEntry. Clears nothing the system wrote: the marker stays, revoked,
 * and `retireReview` makes the entry the analyst's, so the retirement loop never retires it again.
 * The loop turns the revoked marker into the ledger event that counts as a reversal of its decision
 * (retire-promotion.server.ts), the way an analyst's unmerge of an automatic merge is counted.
 */
export function restoreEntry(
  id: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = d.drones.get(id);
  if (!drone) return undefined;
  const next = restoredByAnalyst(drone, at);
  if (!next) return undefined;
  d.drones.upsert(next, (fresh) => restoredByAnalyst(fresh, at) ?? fresh);
  return next;
}
