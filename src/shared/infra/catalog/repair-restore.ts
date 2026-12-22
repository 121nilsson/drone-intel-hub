import type { Drone, PayloadObservation, SystemRelationClaim } from "@/entities/drone/types";
import { withoutFilledDate, type DatedEvent } from "@/entities/drone/event-date-repair";
import { withInventedLabels, type StartingLabels } from "@/entities/drone/starting-data";
import { recountSources } from "@/entities/drone/verification-sources";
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

/** See CatalogMutations.restoreStartingLabels. */
export function restoreStartingLabels(
  droneId: string,
  labels: StartingLabels,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = storedEntry(d.drones, droneId);
  const keys = new Set(labels.claims.map((c) => c.specKey));
  const apply = (fresh: Drone): Drone | undefined => {
    const back = withInventedLabels(fresh, labels, at);
    return (
      back && { ...back, specs: back.specs.map((s) => (keys.has(s.key) ? recountSources(s) : s)) }
    );
  };
  const next = drone && apply(drone);
  if (!next) return undefined;
  d.drones.upsert(next, (fresh) => apply(fresh) ?? fresh);
  return next;
}

/** See CatalogMutations.restoreEventDate. */
export function restoreEventDate(
  droneId: string,
  dated: DatedEvent,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  // The document itself, also of an entry merged into another: the repair dated its own events.
  const drone = d.drones.get(droneId);
  const next = drone && withoutFilledDate(drone, dated, at);
  if (!next) return undefined;
  d.drones.upsert(next, (fresh) => withoutFilledDate(fresh, dated, at) ?? fresh);
  return next;
}

const analystCounterpart = (from: Drone, toId: string) =>
  (from.relations ?? []).some(
    (c) =>
      c.kind === "counterpart_to" &&
      c.targetSystemId === toId &&
      c.review?.by === "analyst" &&
      c.review.verdict === "confirmed",
  );

/**
 * See CatalogMutations.restoreCounterpart. `linkSystems` refuses a link that either entry still
 * lists, and after a repair run that was full the other entry still lists its own unreviewed copy,
 * which the next run removes: the link would be gone on both ends. So this writes the analyst's
 * confirmed claim whatever unreviewed copy is left; `analystCounterpartPairs` reads it for both
 * directions, and the repair keeps the pair.
 */
export function restoreCounterpart(
  droneId: string,
  otherId: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const source = storedEntry(d.drones, droneId);
  const target = storedEntry(d.drones, otherId);
  if (!source || !target || source.id === target.id) return undefined;
  if (analystCounterpart(source, target.id) || analystCounterpart(target, source.id))
    return undefined;
  const claim: SystemRelationClaim = {
    id: `rel-${target.id}-counterpart_to`,
    targetSystemId: target.id,
    kind: "counterpart_to",
    status: "verified",
    date: at,
    review: { verdict: "confirmed", by: "analyst", at },
  };
  const apply = (fresh: Drone): Drone => ({
    ...fresh,
    relations: [
      ...(fresh.relations ?? []).filter(
        (c) => !(c.targetSystemId === target.id && c.kind === "counterpart_to"),
      ),
      claim,
    ],
    counterpartIds: [...new Set([...fresh.counterpartIds, target.id])],
    updatedAt: at,
  });
  const next = apply(source);
  d.drones.upsert(next, apply);
  return next;
}
