import type { Drone } from "@/entities/drone/types";
import { isWeight } from "./display";
import { hasName } from "./linking";
import { quotesProduct } from "./presentation";
import type { Procurement } from "./types";

/**
 * Contracts that name a system. Matching is exact on a catalog id, a system name or an alias;
 * `product` is only used when the extractor stored a system name there and the deal's own text has it:
 * a model fills that field from the whole post, also for a deal filed under no system. Deliberately
 * not substring matching: "FPV drones" must not attach every FPV contract to every FPV system.
 *
 * Two entries can have one name (L3Harris's VAMPIRE and Baba Yaga, called Vampire), so a name that is
 * one of an entry the contract has by its id says nothing of another. `catalog` is where those
 * entries are looked up.
 */
export function contractsForDrone(
  procurements: readonly Procurement[],
  drone: Drone,
  catalog: readonly Drone[] = [],
): Procurement[] {
  const ids = [drone.id, ...(drone.viewOf ?? [])];
  const named = (p: Procurement, value: string | undefined) =>
    !!value?.trim() &&
    hasName(drone, value) &&
    !catalog.some(
      (d) =>
        !ids.includes(d.id) &&
        [d.id, ...(d.viewOf ?? [])].some((id) => p.systemIds?.includes(id)) &&
        hasName(d, value),
    );
  return procurements
    .filter(
      (p) =>
        !isWeight(p) &&
        (ids.some((id) => p.systemIds?.includes(id)) ||
          p.systemNames?.some((name) => named(p, name)) ||
          (named(p, p.product) && quotesProduct(p))),
    )
    .sort(byNewestContract);
}

/** Newest announcement first; the record's creation date is the fallback for undated reports. */
export function byNewestContract(a: Procurement, b: Procurement): number {
  const at = Date.parse(a.announcedAt ?? a.createdAt);
  const bt = Date.parse(b.announcedAt ?? b.createdAt);
  return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
}
