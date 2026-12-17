import type { Drone, PayloadObservation } from "@/entities/drone/types";
import { storedEntry } from "@/shared/infra/catalog-view";
import type { CatalogDeps } from "./shared";

const same = (a: PayloadObservation, b: PayloadObservation) =>
  a.name === b.name &&
  a.quantity === b.quantity &&
  a.evidence === b.evidence &&
  a.sourceId === b.sourceId;

/**
 * See CatalogMutations.restorePayload. The observation goes back as the ledger kept it, marked
 * `kept`, which is what stops the catalogue repair from dropping it again (`isWeaponCount`). One
 * that is on the entry already is only marked. Only the fields an observation has are stored: the
 * caller read them from a ledger event.
 */
export function restorePayload(
  droneId: string,
  observation: PayloadObservation,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = storedEntry(d.drones, droneId);
  if (!drone || !observation.name) return undefined;
  const kept = { by: "analyst" as const, at };
  const back: PayloadObservation = {
    name: observation.name,
    ...(observation.category ? { category: observation.category } : {}),
    ...(observation.quantity !== undefined ? { quantity: observation.quantity } : {}),
    ...(observation.weightKg !== undefined ? { weightKg: observation.weightKg } : {}),
    ...(observation.evidence ? { evidence: observation.evidence } : {}),
    ...(observation.confidence !== undefined ? { confidence: observation.confidence } : {}),
    ...(observation.sourceId ? { sourceId: observation.sourceId } : {}),
    kept,
  };
  const apply = (fresh: Drone): Drone => {
    const payloads = fresh.payloads ?? [];
    return {
      ...fresh,
      payloads: payloads.some((p) => same(p, back))
        ? payloads.map((p) => (same(p, back) ? { ...p, kept: p.kept ?? kept } : p))
        : [...payloads, back],
      updatedAt: at,
    };
  };
  const next = apply(drone);
  d.drones.upsert(next, apply);
  return next;
}
