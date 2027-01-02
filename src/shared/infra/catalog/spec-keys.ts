import { vetoKeyMapping } from "@/entities/drone/spec-key-healing";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import type { SpecKeyChange } from "@/shared/contracts/catalog";
import type { CatalogDeps } from "./shared";

/** See CatalogMutations.withdrawSpecKey. */
export function withdrawSpecKey(
  key: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): { restored: number } {
  let restored = 0;
  for (const drone of d.drones.list()) {
    const next = vetoKeyMapping(drone, key, at);
    if (!next) continue;
    d.drones.upsert(next, (fresh) => vetoKeyMapping(fresh, key, at) ?? fresh);
    restored++;
  }
  return { restored };
}

/** See CatalogMutations.renameSpecKey. */
export const renameSpecKey = (key: string, label: string, d: Pick<CatalogDeps, "drones">) =>
  changeEverywhere(
    d,
    (s) => s.key === key && s.label !== label,
    (s) => ({ ...s, label }),
  );

/** See CatalogMutations.dropSpecKey. */
export const dropSpecKey = (key: string, d: Pick<CatalogDeps, "drones">) =>
  changeEverywhere(
    d,
    (s) => s.key === key,
    () => undefined,
  );

/**
 * One change to an attribute on every stored entry that holds it. It goes over the stored documents
 * and not the catalogue a page shows: there a merge group is one entry that cannot be written, and
 * the first such entry stopped the change halfway. An entry that fails does not stop the rest, and
 * what was stored is read back, because the cache shows a change before the store has taken it.
 */
async function changeEverywhere(
  { drones }: Pick<CatalogDeps, "drones">,
  due: (spec: SpecAttribute) => boolean,
  change: (spec: SpecAttribute) => SpecAttribute | undefined,
): Promise<SpecKeyChange> {
  const holds = (drone: Drone) => drone.specs.some(due);
  const apply = (drone: Drone): Drone => ({
    ...drone,
    specs: drone.specs.flatMap((s) => (due(s) ? (change(s) ?? []) : s)),
  });
  const targets = drones.list().filter(holds);
  const written = targets.map((drone) => {
    try {
      drones.upsert(apply(drone), apply);
      return true;
    } catch (e) {
      console.error(`[catalog] ${drone.id} could not be changed`, e);
      return false;
    }
  });
  const stored = await Promise.all(
    targets.map(async ({ id }, i) => {
      if (!written[i] || !drones.confirmed) return written[i]!;
      try {
        const row = await drones.confirmed.read(id);
        // Deleted meanwhile: it no longer holds the attribute.
        return !row || !holds(row.doc);
      } catch {
        return false;
      }
    }),
  );
  const changed = stored.filter(Boolean).length;
  return { changed, failed: targets.length - changed };
}
