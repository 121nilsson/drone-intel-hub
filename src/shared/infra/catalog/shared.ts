import type { Drone } from "@/entities/drone/types";
import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import type {
  CandidateRepository,
  ConfirmedDroneEdits,
  DispatchRepository,
  DroneRepository,
  ProcurementRepository,
} from "@/shared/contracts/repository";

/**
 * The repositories the catalog operations work on.
 *
 * The dispatch repository is optional: only the removal operations count feed posts, so a
 * caller without one still gets a correct (if smaller) report.
 */
export interface CatalogDeps {
  drones: DroneRepository;
  candidates: CandidateRepository;
  dispatches?: DispatchRepository;
  /** Only for putting a deal's links back; without it there is no deal to find. */
  procurements?: ProcurementRepository;
}

export function confirmedDrones(drones: DroneRepository) {
  if (!drones.confirmed) throw new Error("This catalog cannot confirm storage writes.");
  return drones.confirmed;
}

export function guardCatalogChange(storage: ConfirmedDroneEdits) {
  if (!storage.guarded) throw new Error("This storage cannot safely change two catalog entries.");
  return storage.guarded;
}

export async function confirmedVersion(storage: ConfirmedDroneEdits, doc: Drone) {
  const row = await storage.read(doc.id);
  if (!row || canonicalJsonStringify(row.doc) !== canonicalJsonStringify(doc))
    throw new Error("The confirmed catalog entry changed. Refresh and retry.");
  return row;
}

/**
 * Whether another entry links to `id` through any legacy list or typed relation. Shared by the
 * merge (which re-points such links) and the removal (which drops them).
 */
export function linksTo(drone: Drone, id: string): boolean {
  return (
    (drone.relations ?? []).some((r) => r.targetSystemId === id) ||
    (drone.relationCitations ?? []).some((c) => c.targetSystemId === id) ||
    (drone.distinctFrom ?? []).includes(id) ||
    drone.counterpartIds.includes(id) ||
    drone.variantOfId === id ||
    (drone.variantIds?.includes(id) ?? false)
  );
}
