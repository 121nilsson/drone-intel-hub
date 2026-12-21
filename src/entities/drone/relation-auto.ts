import { isModificationOf } from "./designation";
import { canonicalId } from "./identity-group";
import { carriedHistory, reapplyCheck, withdrawal } from "./reapply";
import { declined, isRelationActive, relationProblem } from "./system-hierarchy";
import type { Drone, RelationAutoDecision, SystemRelationClaim } from "./types";

/**
 * Applying and taking back a variant relation without an analyst, the way alias-claims.ts does for
 * aliases. The relation is stored as a verified claim that carries what it rested on (`auto`), no
 * analyst `review`, and a mark of whether it wrote the legacy `variantOfId` link, so withdrawing it
 * removes only a link it made. An analyst's verdict is never overwritten, in either direction.
 *
 * A relation moves no claims: unlike an alias it files nothing under a system, so withdrawing it
 * leaves nothing to re-file. What it does change is how the family reads (a variant inherits its
 * parent's specs where it has none), and that follows the claim at once.
 */

const claimId = (parentId: string) => `rel-${parentId}-variant_of`;

/** The system's own claim about `child` being a variant of `parent`, if one exists. */
export const variantClaim = (child: Drone, parentId: string): SystemRelationClaim | undefined =>
  (child.relations ?? []).find((r) => r.targetSystemId === parentId && r.kind === "variant_of");

/** Whether the system may act on this pair: no verdict, no refusal, nothing already holding. */
export function mayAutoRelate(child: Drone, parent: Drone, catalog: readonly Drone[]): boolean {
  if (declined(child, parent.id, "variant_of")) return false;
  const existing = variantClaim(child, parent.id);
  if (existing?.review) return false;
  if (existing && isRelationActive(existing)) return false;
  const without = {
    ...child,
    relations: (child.relations ?? []).filter((r) => r !== existing),
  };
  return !relationProblem(without, parent, "variant_of", catalog);
}

/** Whether a relation the system withdrew may return on `sources` independent sources at `at`. */
export function relationReapplyCheck(claim: SystemRelationClaim, sources: number, at: string) {
  return reapplyCheck(claim.auto, {
    evidence: sources,
    stoodOn: claim.auto?.sources ?? 0,
    at: Date.parse(at),
    ruled: !!claim.review,
  });
}

/**
 * Store `child` as a variant of `parent`, resting on `auto`. Undefined when it may not, which
 * includes a withdrawn relation that has not earned its return (reapply.ts); a return keeps the flaps.
 */
export function autoApproveRelation(
  child: Drone,
  parent: Drone,
  catalog: readonly Drone[],
  auto: RelationAutoDecision,
  at: string,
): Drone | undefined {
  if (!mayAutoRelate(child, parent, catalog)) return undefined;
  const existing = variantClaim(child, parent.id);
  if (existing?.auto?.revokedAt && !relationReapplyCheck(existing, auto.sources, at).ok)
    return undefined;
  const claim: SystemRelationClaim = {
    ...(existing ?? {}),
    id: existing?.id ?? claimId(parent.id),
    targetSystemId: parent.id,
    kind: "variant_of",
    status: "verified",
    date: existing?.date ?? at,
    auto: { ...auto, ...carriedHistory(existing?.auto, auto.sources) },
    wroteLegacy: child.variantOfId !== parent.id,
  };
  return {
    ...child,
    relations: [...(child.relations ?? []).filter((r) => r !== existing), claim],
    variantOfId: parent.id,
    updatedAt: at,
  };
}

/** Take an automatic relation back: a candidate again, and the legacy link it wrote removed. */
export function autoRevokeRelation(
  child: Drone,
  id: string,
  reason: string,
  at: string,
  /** The independent sources counted now, when the caller has read them. */
  evidenceNow?: number,
): Drone | undefined {
  const claim = (child.relations ?? []).find((r) => r.id === id);
  if (!claim || claim.review || !claim.auto || claim.auto.revokedAt) return undefined;
  const revoked: SystemRelationClaim = {
    ...claim,
    status: "candidate",
    wroteLegacy: false,
    auto: {
      ...claim.auto,
      ...withdrawal(claim.auto, claim.auto.sources, at, evidenceNow),
      revokedReason: reason.slice(0, 300),
    },
  };
  const { variantOfId, ...rest } = child;
  const keepLegacy = !claim.wroteLegacy && variantOfId === claim.targetSystemId;
  return {
    ...(keepLegacy ? child : rest),
    relations: (child.relations ?? []).map((r) => (r.id === id ? revoked : r)),
    updatedAt: at,
  };
}

/**
 * Why a stored variant relation nobody decided on is wrong by the catalogue's own links, or
 * undefined. The typed relations were first copied from both ends of the older links, and where a
 * parent's list and the entry's own pointer disagreed the list won: F-35A became a variant of the
 * F-16, whose list held it, though it points at the F-35. The entry's own pointer is what it was
 * filed by, so the copy yields to it; and of two entries that each point at the other, the plain
 * designation is not the variant of its own modification.
 */
export function contradictedRelation(
  child: Drone,
  claim: SystemRelationClaim,
  catalog: readonly Drone[],
): string | undefined {
  if (claim.kind !== "variant_of" || claim.status !== "verified" || claim.review || claim.auto)
    return undefined;
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const parent = byId.get(claim.targetSystemId);
  if (!parent) return undefined;
  const pointsAt = (d: Drone) =>
    d.variantOfId && byId.has(d.variantOfId) ? canonicalId(d.variantOfId, byId) : undefined;
  const own = pointsAt(child);
  if (own && own !== canonicalId(parent.id, byId))
    return `${child.name}'s own link names ${byId.get(own)!.name} as its parent`;
  if (pointsAt(parent) !== canonicalId(child.id, byId)) return undefined;
  if (!own) return `${parent.name}'s own link says it is the variant of the two`;
  return isModificationOf(parent.name, child.name)
    ? `each names the other as its parent, and ${parent.name} is a modification of ${child.name}`
    : undefined;
}

/** The child with a contradicted relation returned to candidate, and its own pointer to it gone. */
export function withdrawContradicted(child: Drone, id: string, reason: string, at: string): Drone {
  const target = child.relations?.find((r) => r.id === id)?.targetSystemId;
  const { variantOfId, ...rest } = child;
  return {
    ...rest,
    ...(variantOfId && variantOfId !== target ? { variantOfId } : {}),
    relations: (child.relations ?? []).map((r) =>
      r.id === id
        ? {
            ...r,
            status: "candidate" as const,
            autoCheckedAt: at,
            notes: `returned to candidate by the system: ${reason}`,
          }
        : r,
    ),
    updatedAt: at,
  };
}

/** Note that the system re-read the archive and the relation still holds. */
export function markRelationChecked(child: Drone, id: string, at: string): Drone | undefined {
  const claim = (child.relations ?? []).find((r) => r.id === id);
  if (!claim?.auto || claim.review) return undefined;
  return {
    ...child,
    relations: (child.relations ?? []).map((r) =>
      r.id === id ? { ...r, auto: { ...claim.auto!, checkedAt: at } } : r,
    ),
  };
}
