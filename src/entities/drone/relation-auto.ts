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
