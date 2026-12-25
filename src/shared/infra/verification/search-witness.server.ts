import {
  hasSearchedClaims,
  searchWitnesses,
  stampSearchWitnesses,
} from "@/entities/drone/search-only";
import type { Drone } from "@/entities/drone/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { fromMonitoredOutlet } from "@/shared/infra/sources/gap-collection.server";
import {
  LocalSourceRepository,
  type LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";

/**
 * Marks which figures from pages our own search found are vouched for by an outlet we follow, and
 * takes the mark off when none does any more (entities/drone/search-only.ts). Runs with the hourly
 * verification, over settled claims too, since what changes is the other reports. When the outlets
 * cannot be read the marks stay as they are: an unmarked figure is unconfirmed. Returns the entries
 * written.
 */
export async function stampSearched(
  drones: LocalDroneRepository,
  documents: ServerDocumentStore,
  now = new Date(),
): Promise<number> {
  const catalogue = drones.list();
  if (!hasSearchedClaims(catalogue)) return 0;
  const { ctx } = await loadIndependence(documents, now);
  if (!ctx.gapOnly) return 0;
  const sources = new LocalSourceRepository();
  try {
    await sources.attach(documents);
  } catch (e) {
    console.error("[verification:run] could not read the sources; search marks stay", e);
    return 0;
  }
  const witnesses = searchWitnesses(catalogue, { ...ctx, gapOnly: ctx.gapOnly }, (url) =>
    fromMonitoredOutlet(url, sources.list()),
  );
  let written = 0;
  const at = now.toISOString();
  for (const d of catalogue) {
    const stamp = (entry: Drone) => stampSearchWitnesses(entry, witnesses, at);
    const next = stamp(d);
    if (next === d) continue;
    drones.upsert(next, stamp);
    written++;
  }
  return written;
}
