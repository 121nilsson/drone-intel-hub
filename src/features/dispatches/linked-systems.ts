import { canonicalId } from "@/entities/drone/identity-group";
import type { Drone, NameOf } from "@/entities/drone/types";

/** Every stored entry by the id a post can carry, retired and merged ones included. */
export const systemsById = (stored: readonly Drone[]): ReadonlyMap<string, Drone> =>
  new Map(stored.map((d) => [d.id, d]));

/**
 * The systems a post is linked to, as the catalogue names them today. A post keeps the id it was
 * filed under, so an entry merged into another answers as the one it was merged into, once. An id
 * the catalogue no longer holds has no name and no page, and is left out.
 */
export function linkedSystems(
  ids: readonly string[] | undefined,
  byId: ReadonlyMap<string, Drone>,
): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const id of ids ?? []) {
    const system = byId.get(canonicalId(id, byId));
    if (system) seen.set(system.id, system.name);
  }
  return [...seen].map(([id, name]) => ({ id, name }));
}

/** What a search for a system's posts finds it by: the name it is shown by and every one of its own. */
export const searchedNames = (
  drones: readonly Drone[],
  nameOf: NameOf,
): ReadonlyMap<string, string> =>
  new Map(
    drones.map((d) => [
      d.id,
      [nameOf(d), d.name, d.cyrillic ?? "", ...d.aliases].join(" | ").toLowerCase(),
    ]),
  );
