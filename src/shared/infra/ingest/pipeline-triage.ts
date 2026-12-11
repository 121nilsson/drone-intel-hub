import type { Drone, Extraction } from "@/entities/drone/types";
import { collisionKey } from "./pipeline-internal";

// The name gates live with the queue's standings (entities/drone/queue-standing.ts), so the page
// that says why a candidate waits and the sync that acts on it read one definition.
export {
  LEARNED_NEGATIVE_REPEATS,
  ORGANISATION,
  learnedNegativeKeys,
  notASystemName,
  retiredNameKeys,
  suppressedNameKeys,
} from "@/entities/drone/queue-standing";

/** True when any of the extraction's names is already a catalog name or alias. */
export function collidesWithCatalog(e: Extraction, catalog: Drone[]): boolean {
  const known = new Set<string>();
  for (const d of catalog) {
    if (d.name) known.add(collisionKey(d.name));
    if (d.cyrillic) known.add(collisionKey(d.cyrillic));
    for (const a of d.aliases) known.add(collisionKey(a));
  }
  return [e.name ?? "", ...e.aliases].some((n) => n.trim() && known.has(collisionKey(n)));
}
