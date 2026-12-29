import type {
  Drone,
  PayloadObservation,
  SupplyComponent,
  SystemRelationClaim,
} from "@/entities/drone/types";
import { countryCode, isKnownCountry } from "@/entities/normalization/country";
import { componentKey } from "@/entities/drone/component-key";
import { withDatePutBack, type DatedEvent } from "@/entities/drone/event-date-repair";
import { withInventedLabels, type StartingLabels } from "@/entities/drone/starting-data";
import { recountSources } from "@/entities/drone/verification-sources";
import { withLinks } from "@/entities/procurement/linking";
import type { DealLinks, Procurement } from "@/entities/procurement/types";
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

/**
 * See CatalogMutations.restoreComponent. As a payload: the part goes back marked `kept`, which is
 * what stops the repair (`isMisreadPart`), a re-reading of its post and an undo from taking it out.
 */
export function restoreComponent(
  droneId: string,
  part: SupplyComponent,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = storedEntry(d.drones, droneId);
  if (!drone || !part.part) return undefined;
  const kept = { by: "analyst" as const, at };
  const back: SupplyComponent = {
    part: part.part,
    manufacturer: part.manufacturer,
    origin: part.origin,
    ...(part.category ? { category: part.category } : {}),
    ...(part.model ? { model: part.model } : {}),
    ...(part.evidence ? { evidence: part.evidence } : {}),
    ...(part.confidence !== undefined ? { confidence: part.confidence } : {}),
    ...(part.sourceId ? { sourceId: part.sourceId } : {}),
    kept,
  };
  const key = componentKey(back);
  const apply = (fresh: Drone): Drone => ({
    ...fresh,
    components: fresh.components.some((c) => componentKey(c) === key)
      ? fresh.components.map((c) => (componentKey(c) === key ? { ...c, kept: c.kept ?? kept } : c))
      : [...fresh.components, back],
    updatedAt: at,
  });
  const next = apply(drone);
  d.drones.upsert(next, apply);
  return next;
}

/** See CatalogMutations.restoreOperator. */
export function restoreOperator(
  droneId: string,
  code: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  // The document itself, also of an entry merged into another: the repair changed its own list.
  const drone = d.drones.get(droneId);
  const known = countryCode(code);
  const kept = (fresh: Drone) => fresh.operatorsKept?.some((k) => k.code === known);
  const keeps = (fresh: Drone) => kept(fresh) && fresh.operators.includes(known);
  if (!drone || !isKnownCountry(known) || keeps(drone)) return undefined;
  const apply = (fresh: Drone): Drone =>
    keeps(fresh)
      ? fresh
      : {
          ...fresh,
          operators: [...new Set([...fresh.operators, known])],
          ...(kept(fresh)
            ? {}
            : {
                operatorsKept: [
                  ...(fresh.operatorsKept ?? []),
                  { code: known, by: "analyst" as const, at },
                ],
              }),
          updatedAt: at,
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
  // The document itself, also of an entry merged into another: the repair changed its own events.
  const drone = d.drones.get(droneId);
  const next = drone && withDatePutBack(drone, dated, at);
  if (!next) return undefined;
  d.drones.upsert(next, (fresh) => withDatePutBack(fresh, dated, at) ?? fresh);
  return next;
}

/** See CatalogMutations.restoreDealLinks. */
export function restoreDealLinks(
  dealId: string,
  links: DealLinks,
  d: Pick<CatalogDeps, "procurements">,
  at = new Date().toISOString(),
): Procurement | undefined {
  const deal = d.procurements?.list().find((p) => p.id === dealId);
  const gone = (p: Procurement) =>
    (links.systemIds ?? []).some((id) => !p.systemIds?.includes(id)) ||
    (links.systemNames ?? []).some((name) => !p.systemNames?.includes(name));
  if (!deal || !gone(deal)) return undefined;
  // Two runs may have narrowed one deal: what an earlier undo put back stays.
  const all = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
  const apply = (fresh: Procurement): Procurement => {
    const product = links.product ?? fresh.product;
    return {
      ...withLinks(fresh, {
        systemIds: all(links.systemIds, fresh.systemIds),
        systemNames: all(links.systemNames, fresh.systemNames),
        ...(product ? { product } : {}),
      }),
      linksKept: { by: "analyst", at },
    };
  };
  const next = apply(deal);
  d.procurements!.update(next, apply);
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
