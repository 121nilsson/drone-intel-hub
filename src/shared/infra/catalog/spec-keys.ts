import { vetoKeyMapping } from "@/entities/drone/spec-key-healing";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import type { DroppedSpecs, SpecKeyChange, SpecKeyClaims } from "@/shared/contracts/catalog";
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

/** See CatalogMutations.specKeyClaims. */
export function specKeyClaims(key: string, { drones }: Drones): SpecKeyClaims {
  const claims = drones
    .list()
    .flatMap((drone) => drone.specs.filter((s) => s.key === key).flatMap((s) => s.claims));
  return { claims: claims.length, reviewed: claims.filter((c) => c.review).length };
}

/** See CatalogMutations.dropSpecKey. */
export async function dropSpecKey(key: string, d: Drones) {
  const dropped = new Map<string, { at: number; spec: SpecAttribute }[]>();
  const change = await changeEverywhere(
    d,
    (drone) => drone.specs.some((s) => s.key === key),
    (drone) => {
      // Kept each time it is made: on a copy another writer changed, that copy is what is dropped.
      dropped.set(
        drone.id,
        drone.specs.flatMap((spec, at) => (spec.key === key ? { at, spec } : [])),
      );
      return { ...drone, specs: drone.specs.filter((s) => s.key !== key) };
    },
  );
  return { ...change, dropped };
}

/** See CatalogMutations.restoreSpecKey. */
export function restoreSpecKey(dropped: DroppedSpecs, d: Drones) {
  const place = ({ key, scope }: SpecAttribute) => `${key}|${scope ?? ""}`;
  const missing = (drone: Drone) => {
    const held = new Set(drone.specs.map(place));
    return (dropped.get(drone.id) ?? []).filter(({ spec }) => !held.has(place(spec)));
  };
  return changeEverywhere(
    d,
    (drone) => missing(drone).length > 0,
    (drone) => {
      const specs = [...drone.specs];
      for (const { at, spec } of missing(drone)) specs.splice(at, 0, spec);
      return { ...drone, specs };
    },
    // A row another writer stored meanwhile stays, and is not one that was put back.
    (drone) => {
      const claims = new Set(drone.specs.flatMap((s) => s.claims.map((c) => c.id)));
      return dropped.get(drone.id)!.some(({ spec }) => spec.claims.some((c) => claims.has(c.id)));
    },
  );
}

/**
 * One change on every stored entry it is due on. It goes over the stored documents and not the
 * catalogue a page shows: there a merge group is one entry that cannot be written. What was stored
 * is read back, because the cache shows a change before the store has taken it. With `landed`, an
 * entry counts as changed only when the stored copy holds what the change wrote.
 */
async function changeEverywhere(
  { drones }: Drones,
  due: (drone: Drone) => boolean,
  change: (drone: Drone) => Drone,
  landed?: (drone: Drone) => boolean,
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
        if (row && due(row.doc)) return "failed";
        return !landed || (row && landed(row.doc)) ? "changed" : "left";
      } catch {
        return "failed";
      }
    }),
  );
  const count = (outcome: string) => done.filter((d) => d === outcome).length;
  return { changed: count("changed"), failed: count("failed") };
}
