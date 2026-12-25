import {
  relationDemotionInForce,
  restoreRelation as restoredRelation,
} from "@/entities/drone/relation-auto";
import type { Drone, RelationKind } from "@/entities/drone/types";
import {
  groupLinkedKinds,
  relationProblem,
  withDeclinedRelation,
  withoutDeclined,
  withRelation,
  withRelationReview,
  withUnlink,
} from "@/entities/drone/system-hierarchy";
import { catalogueOf, storedEntry, storedGroup } from "@/shared/infra/catalog-view";
import type { CatalogDeps } from "./shared";

/** See CatalogMutations.linkSystems. */
export function linkSystems(
  sourceId: string,
  targetId: string,
  kind: RelationKind,
  d: Pick<CatalogDeps, "drones">,
  role?: string,
  at = new Date().toISOString(),
): Drone | undefined {
  // A merge group is one system: a link to or from a merged-away id is the kept entry's link.
  const sources = storedGroup(d.drones, sourceId);
  const targets = storedGroup(d.drones, targetId);
  const source = sources[0];
  const target = targets[0];
  if (!source || !target) return undefined;
  if (relationProblem(source, target, kind, catalogueOf(d.drones))) return undefined;
  const sourceIds = sources.map((m) => m.id);
  const targetIds = targets.map((m) => m.id);
  // An earlier unlink is recorded towards every member of the group, and would hide the new link.
  const apply = (fresh: Drone) =>
    withRelation(
      withoutDeclined(fresh, targetIds, kind, at),
      target,
      kind,
      catalogueOf(d.drones),
      at,
      role,
    );
  const next = apply(source);
  d.drones.upsert(next, apply);
  // A counterpart is turned down on both sides, and either side's word hides it.
  if (kind === "counterpart_to")
    for (const member of targets) {
      const clear = (fresh: Drone) => withoutDeclined(fresh, sourceIds, kind, at);
      const cleared = clear(member);
      if (cleared !== member) d.drones.upsert(cleared, clear);
    }
  return next;
}

/** See CatalogMutations.unlinkSystems. */
export function unlinkSystems(
  sourceId: string,
  targetId: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  // A merge group is shown as one entry, and the link it shows may be stored on a merged-away
  // member or point at one: every member is cleared, on both sides.
  const sources = storedGroup(d.drones, sourceId);
  const targets = storedGroup(d.drones, targetId);
  const source = sources[0];
  if (!source || !targets[0] || source.id === targets[0].id) return undefined;
  // Both sides, each recording the unlink: a counterpart is listed on each, a parent may list its
  // variant, and a report naming both would otherwise bring the link back.
  const writes = [
    ...unlinkGroup(sources, targets, d, at),
    ...unlinkGroup(targets, sources, d, at),
  ].filter((w) => w.next !== w.stored);
  if (!writes.length) return undefined;
  for (const w of writes) d.drones.upsert(w.next, w.apply);
  return writes.find((w) => w.stored.id === source.id)?.next ?? source;
}

/**
 * One side of an unlink: each member with its links to `others` turned down. The entry the group
 * answers to records every kind too, because later reports are filed on it.
 */
function unlinkGroup(
  group: readonly Drone[],
  others: readonly Drone[],
  d: Pick<CatalogDeps, "drones">,
  at: string,
) {
  return group.map((stored, i) => {
    // Read before anything is written: a replay on a changed document finds the others cleared.
    const known = others.map((o, j) =>
      i === 0 && j === 0 ? groupLinkedKinds(group, others) : groupLinkedKinds([stored], [o]),
    );
    const apply = (fresh: Drone) =>
      others.reduce((next, o, j) => withUnlink(next, d.drones.get(o.id) ?? o, at, known[j]), fresh);
    return { stored, next: apply(stored), apply };
  });
}

/** See CatalogMutations.reviewRelation. */
export function reviewRelation(
  droneId: string,
  claimId: string,
  verdict: "confirmed" | "rejected" | null,
  d: Pick<CatalogDeps, "drones">,
  notes?: string,
  at = new Date().toISOString(),
): Drone | undefined {
  // The claim stays on the document it was filed on, whichever entry of the merge group shows it.
  const drone =
    storedGroup(d.drones, droneId).find((m) => m.relations?.some((r) => r.id === claimId)) ??
    storedEntry(d.drones, droneId);
  if (!drone) return undefined;
  const next = withRelationReview(drone, claimId, verdict, at, notes);
  if (!next) return undefined;
  d.drones.upsert(next, (fresh) => withRelationReview(fresh, claimId, verdict, at, notes) ?? fresh);
  const claim = drone.relations?.find((r) => r.id === claimId);
  if (verdict === "rejected" && claim?.kind === "variant_of")
    dropFromVariantList(claim.targetSystemId, drone.id, d, at);
  if (verdict === "rejected" && claim?.kind === "counterpart_to")
    dropFromCounterparts(claim.targetSystemId, drone.id, d, at);
  return next;
}

/** See CatalogMutations.restoreRelation. */
export function restoreRelation(
  droneId: string,
  claimId: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  // The claim stays on the document it was filed on, whichever entry of the merge group shows it.
  const child = storedGroup(d.drones, droneId).find((m) =>
    m.relations?.some((r) => r.id === claimId && relationDemotionInForce(r)),
  );
  const claim = child?.relations?.find((r) => r.id === claimId);
  const parent = claim && d.drones.get(claim.targetSystemId);
  if (!child || !parent) return undefined;
  const restored = (c: Drone, p: Drone) => restoredRelation(c, p, claimId, "", at, "analyst");
  const next = restored(child, parent);
  if (!next) return undefined;
  d.drones.upsert(next.child, (fresh) => restored(fresh, parent)?.child ?? fresh);
  if (next.parent !== parent)
    d.drones.upsert(next.parent, (fresh) => restored(child, fresh)?.parent ?? fresh);
  return next.child;
}

/** See CatalogMutations.declineRelation. */
export function declineRelation(
  sourceId: string,
  targetId: string,
  kind: RelationKind,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const source = storedEntry(d.drones, sourceId);
  if (!source) return undefined;
  const apply = (fresh: Drone) => withDeclinedRelation(fresh, targetId, kind, at);
  const next = apply(source);
  if (next !== source) d.drones.upsert(next, apply);
  if (kind === "variant_of") dropFromVariantList(targetId, source.id, d, at);
  if (kind === "counterpart_to") dropFromCounterparts(targetId, source.id, d, at);
  return next;
}

/** A turned-down counterpart leaves the other side's legacy list too: the pipeline lists both. */
function dropFromCounterparts(
  otherId: string,
  droneId: string,
  d: Pick<CatalogDeps, "drones">,
  at: string,
) {
  const other = storedEntry(d.drones, otherId);
  if (!other?.counterpartIds.includes(droneId)) return;
  const apply = (fresh: Drone): Drone =>
    fresh.counterpartIds.includes(droneId)
      ? {
          ...fresh,
          counterpartIds: fresh.counterpartIds.filter((id) => id !== droneId),
          updatedAt: at,
        }
      : fresh;
  d.drones.upsert(apply(other), apply);
}

/** A turned-down variant leaves its parent's legacy list too, for the readers that use it. */
function dropFromVariantList(
  parentId: string,
  childId: string,
  d: Pick<CatalogDeps, "drones">,
  at: string,
) {
  const parent = storedEntry(d.drones, parentId);
  if (!parent?.variantIds?.includes(childId)) return;
  const apply = (fresh: Drone): Drone =>
    fresh.variantIds?.includes(childId)
      ? { ...fresh, variantIds: fresh.variantIds.filter((id) => id !== childId), updatedAt: at }
      : fresh;
  d.drones.upsert(apply(parent), apply);
}
