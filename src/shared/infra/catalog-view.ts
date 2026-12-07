import type { Drone } from "@/entities/drone/types";
import { canonicalId, catalogueView } from "@/entities/drone/identity-group";
import type { DroneRepository } from "@/shared/contracts/repository";

/**
 * The two ways server code and the catalog operations read a catalogue that holds merge groups.
 * `catalogueOf` is for reading identity and consensus (names, rivals, conflicts); the entries it
 * returns are views and are refused by every write. `storedEntry` is for writing: the stored
 * document an id answers to, which for a merged-away id is the entry it was merged into.
 */
type Readable = Pick<DroneRepository, "list">;

export const catalogueOf = (drones: Readable): Drone[] => catalogueView(drones.list());

/** The id an id answers to; the id itself while nothing is merged. */
export function canonicalIdOf(drones: Readable, id: string): string {
  const list = drones.list();
  if (!list.some((d) => d.mergedInto)) return id;
  return canonicalId(id, new Map(list.map((d) => [d.id, d])));
}

/** The stored document an id answers to (never a view), or undefined when there is none. */
export function storedEntry(drones: Pick<DroneRepository, "list" | "get">, id: string) {
  const own = drones.get(id);
  if (own && !own.mergedInto) return own;
  const root = canonicalIdOf(drones, id);
  return root === id ? own : drones.get(root);
}

/** The stored documents of an id's merge group, the entry it answers to first. */
export function storedGroup(drones: Readable, id: string): Drone[] {
  const list = drones.list();
  if (!list.some((d) => d.mergedInto)) return list.filter((d) => d.id === id);
  const byId = new Map(list.map((d) => [d.id, d]));
  const root = canonicalId(id, byId);
  const members = list.filter((d) => d.id !== root && canonicalId(d.id, byId) === root);
  const head = byId.get(root);
  return head ? [head, ...members] : [];
}
