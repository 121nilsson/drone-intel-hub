import { vetoKeyMapping } from "@/entities/drone/spec-key-healing";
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
