import { vetoKeyMapping } from "@/entities/drone/spec-key-healing";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import type { SpecKeyChange } from "@/shared/contracts/catalog";
import { confirmedDrones, type CatalogDeps } from "./shared";

type Drones = Pick<CatalogDeps, "drones">;

/** See CatalogMutations.withdrawSpecKey. */
export function withdrawSpecKey(
  key: string,
  { drones }: Drones,
  at = new Date().toISOString(),
): { restored: number } {
  const held = drones.list().filter((drone) => vetoKeyMapping(drone, key, at));
  void confirmedDrones(drones).editAll(
    held.map((drone) => drone.id),
    (drone) => vetoKeyMapping(drone, key, at) ?? drone,
  );
  return { restored: held.length };
}

/** See CatalogMutations.renameSpecKey. */
export function renameSpecKey(key: string, label: string, d: Drones) {
  const due = (s: SpecAttribute) => s.key === key && s.label !== label;
  return changeEverywhere(
    d,
    (drone) => drone.specs.some(due),
    (drone) => ({ ...drone, specs: drone.specs.map((s) => (due(s) ? { ...s, label } : s)) }),
  );
}

/** See CatalogMutations.dropSpecKey. */
export const dropSpecKey = (key: string, d: Drones) =>
  changeEverywhere(
    d,
    (drone) => drone.specs.some((s) => s.key === key),
    (drone) => ({ ...drone, specs: drone.specs.filter((s) => s.key !== key) }),
  );

/**
 * One change on every stored entry it is due on. It goes over the stored documents and not the
 * catalogue a page shows: there a merge group is one entry that cannot be written. What was stored
 * is read back, because the cache shows a change before the store has taken it.
 */
async function changeEverywhere(
  { drones }: Drones,
  due: (drone: Drone) => boolean,
  change: (drone: Drone) => Drone,
): Promise<SpecKeyChange> {
  const stored = confirmedDrones(drones);
  const ids = drones
    .list()
    .filter(due)
    .map((drone) => drone.id);
  await stored.editAll(ids, (drone) => (due(drone) ? change(drone) : drone));
  const done = await Promise.all(
    ids.map(async (id) => {
      try {
        const row = await stored.read(id);
        // Deleted meanwhile: there is nothing left to change.
        return !row || !due(row.doc);
      } catch {
        return false;
      }
    }),
  );
  const changed = done.filter(Boolean).length;
  return { changed, failed: ids.length - changed };
}
