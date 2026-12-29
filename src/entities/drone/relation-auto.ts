import { aliasFold, nameTokenKeys } from "./alias-policy";
import { catalogNames } from "./catalog-names";
import { designationRelation, isModificationOf } from "./designation";
import { canonicalId } from "./identity-group";
import { carriedHistory, reapplyCheck, withdrawal } from "./reapply";
import { MIN_RELATION_SOURCES, type NamedTogether } from "./relation-support";
import { declined, isRelationActive, lineage, relationProblem } from "./system-hierarchy";
import type { AliasClaim, Drone, RelationAutoDecision, SystemRelationClaim } from "./types";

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

/** The entry `d`'s own link names as its parent, in its merge group; a link turned down names none. */
function ownParent(d: Drone, byId: Map<string, Drone>): string | undefined {
  const to = d.variantOfId;
  if (!to || !byId.has(to) || declined(d, to, "variant_of")) return undefined;
  return canonicalId(to, byId);
}

const ownNames = (d: Drone) => [d.name, d.cyrillic ?? ""].filter(Boolean);

/**
 * Whether the two are numbered models of one series (CH-7 and CH-47, S-400 and S-300). Neither is
 * the other's variant: a variant keeps the number it is a variant of (F-16V, Geran-5K).
 */
function numberedSiblings(a: Drone, b: Drone): boolean {
  const pairs = ownNames(a).flatMap((x) => ownNames(b).map((y) => designationRelation(x, y)));
  return (
    pairs.includes("different_model") &&
    pairs.every((p) => p === "different_model" || p === "unrelated")
  );
}

/** Whether a name of `a` holds a name of `b`, or the two share a word that is not a number. */
function namesMeet(a: string, b: string): boolean {
  const [x, y] = [aliasFold(a), aliasFold(b)];
  if (x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x))) return true;
  const words = new Set(nameTokenKeys(b));
  return nameTokenKeys(a).some((w) => w.length > 2 && !/^\d+$/.test(w) && words.has(w));
}

/** An alias the system took back that nobody has given back. An analyst's rejection agrees with it. */
const takenBack = (c: AliasClaim): boolean =>
  !!c.demotedAuto &&
  !c.demotedAuto.revokedAt &&
  (c.status === "candidate" || c.status === "rejected");

const NO_MAKER = /^(?:unknown|n\/?a|not (?:stated|specified))$/i;

/** Whether a name of the entry's own, or its maker, is one its parent's line has too. */
function tiedTo(child: Drone, line: readonly Drone[]): boolean {
  const made = !!child.manufacturer && !NO_MAKER.test(child.manufacturer.trim());
  return (
    (made && line.some((d) => d.manufacturer && namesMeet(child.manufacturer!, d.manufacturer))) ||
    ownNames(child).some((n) => line.some((d) => catalogNames(d).some((m) => namesMeet(n, m))))
  );
}

/**
 * The alias a link stood on, when the name has gone back to the family it belongs to and nothing
 * else ties the two: no word of the entry's own name, and a maker the family does not have. OWE
 * 500+ (MBDA) was a variant of Geran-2 because it was filed as "jet Shahed".
 */
function stoodOnAlias(child: Drone, parent: Drone, catalog: readonly Drone[]): string | undefined {
  const maker = child.manufacturer && aliasFold(child.manufacturer);
  if (!maker) return undefined;
  const line = [parent, ...lineage(parent, catalog)];
  const ids = new Set(line.map((d) => d.id));
  const claim = child.aliasClaims?.find((c) => takenBack(c) && ids.has(c.demotedAuto!.ownerId));
  return claim && !tiedTo(child, line) ? claim.alias : undefined;
}

function contradiction(
  child: Drone,
  parent: Drone,
  byId: Map<string, Drone>,
): { reason: string; ownParentId?: string } | undefined {
  const own = ownParent(child, byId);
  if (own && own !== canonicalId(parent.id, byId))
    return {
      reason: `${child.name}'s own link names ${byId.get(own)!.name} as its parent`,
      ownParentId: own,
    };
  if (numberedSiblings(child, parent))
    return {
      reason: `${child.name} and ${parent.name} are numbered models of one series, not a system and its variant`,
    };
  const alias = stoodOnAlias(child, parent, [...byId.values()]);
  if (alias)
    return {
      reason: `it stood on the alias "${alias}", which is not ${child.name}'s, and neither its name nor its maker ties it to ${parent.name}`,
    };
  if (ownParent(parent, byId) !== canonicalId(child.id, byId)) return undefined;
  if (!own) return { reason: `${parent.name}'s own link says it is the variant of the two` };
  return isModificationOf(parent.name, child.name)
    ? {
        reason: `each names the other as its parent, and ${parent.name} is a modification of ${child.name}`,
      }
    : undefined;
}

/**
 * Why a stored variant relation nobody decided on is wrong by the catalogue's own links, or
 * undefined. The typed relations were first copied from both ends of the older links, and where a
 * parent's list and the entry's own pointer disagreed the list won: F-35A became a variant of the
 * F-16, whose list held it, though it points at the F-35. The entry's own pointer is what it was
 * filed by, so the copy yields to it; and of two entries that each point at the other, the plain
 * designation is not the variant of its own modification. Two more grounds need no second link:
 * numbered models of one series, and a link that stood on an alias since taken back. One returned
 * before is left as it is, and the archive can still approve any of them (relation-support.ts).
 */
export function contradictedRelation(
  child: Drone,
  claim: SystemRelationClaim,
  catalog: readonly Drone[],
): { reason: string; ownParentId?: string } | undefined {
  if (!undecided(claim)) return undefined;
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const parent = byId.get(claim.targetSystemId);
  return parent && contradiction(child, parent, byId);
}

/** A stored variant relation neither an analyst nor the archive has decided on. */
const undecided = (claim: SystemRelationClaim): boolean =>
  claim.kind === "variant_of" &&
  claim.status === "verified" &&
  !claim.review &&
  !claim.auto &&
  !claim.demotedAuto;

/**
 * Whether nothing in the catalogue but the link itself ties the two: neither a name nor a maker. Of
 * the stored links on 2026-12-29, 18 had no tie. What the reports say settles those
 * (`untiedReason`).
 */
export function untiedRelation(
  child: Drone,
  claim: SystemRelationClaim,
  catalog: readonly Drone[],
): boolean {
  const parent = undecided(claim) && catalog.find((d) => d.id === claim.targetSystemId);
  return !!parent && !tiedTo(child, [parent, ...lineage(parent, catalog)]);
}

/**
 * Why a link nothing ties is not to be relied on, or undefined. Two systems of one family are named
 * together sooner or later. When two independent sources name the entry and fewer than two ever name
 * it beside its parent, the link has nothing behind it: AN-2 was a variant of the FP-1 drone,
 * General Atomics' Block 5 of the Israeli Arrow 2, and the Kinzhal missile of the Tor. An entry with
 * less written about it is left alone, since silence says nothing there.
 */
export function untiedReason(
  child: Drone,
  parent: Drone,
  named: NamedTogether,
): string | undefined {
  if (named.child < MIN_RELATION_SOURCES || named.both >= MIN_RELATION_SOURCES) return undefined;
  return `neither its name nor its maker ties ${child.name} to ${parent.name}, and ${named.both} of the ${named.child} independent sources that name it name the two together (${MIN_RELATION_SOURCES} needed)`;
}

/** A stored relation the system returned to candidate, and nobody has decided on since. */
export const relationDemotionInForce = (c: SystemRelationClaim): boolean =>
  !!c.demotedAuto && !c.demotedAuto.revokedAt && c.status === "candidate" && !c.review && !c.auto;

const withClaim = (child: Drone, claim: SystemRelationClaim, at: string): Drone => ({
  ...child,
  relations: (child.relations ?? []).map((r) => (r.id === claim.id ? claim : r)),
  updatedAt: at,
});

/**
 * A contradicted relation returned to candidate, with the entry's own link to that parent and the
 * parent's listing of it: left behind, either would go on standing for the relation. Both
 * documents, to be written together; the marker holds what `restoreRelation` puts back.
 */
export function demoteRelation(
  child: Drone,
  parent: Drone,
  claim: SystemRelationClaim,
  why: { reason: string; ownParentId?: string; together?: number },
  at: string,
): { child: Drone; parent: Drone } {
  const clearedLink = child.variantOfId === parent.id;
  const clearedListing = parent.variantIds?.includes(child.id) ?? false;
  const { variantOfId, ...rest } = child;
  return {
    child: withClaim(
      { ...rest, ...(variantOfId && !clearedLink ? { variantOfId } : {}) },
      {
        ...claim,
        status: "candidate",
        autoCheckedAt: at,
        demotedAuto: {
          at,
          reason: why.reason,
          ...(why.ownParentId ? { ownParentId: why.ownParentId } : {}),
          ...(why.together !== undefined ? { together: why.together } : {}),
          ...(clearedLink ? { clearedLink: true as const } : {}),
          ...(clearedListing ? { clearedListing: true as const } : {}),
        },
      },
      at,
    ),
    parent: clearedListing
      ? {
          ...parent,
          variantIds: parent.variantIds!.filter((id) => id !== child.id),
          updatedAt: at,
        }
      : parent,
  };
}

/**
 * Take the return back: the relation, the entry's own link and the parent's listing are as they
 * were stored. By an analyst (`by`) the relation is confirmed as theirs, and by the system the
 * marker keeps the rule from acting on it again. Undefined when there is nothing in force to take
 * back. The entry's own link is put back only where it has none now.
 */
export function restoreRelation(
  child: Drone,
  parent: Drone,
  claimId: string,
  reason: string,
  at: string,
  by: "system" | "analyst" = "system",
): { child: Drone; parent: Drone } | undefined {
  const claim = child.relations?.find((r) => r.id === claimId);
  if (!claim || !relationDemotionInForce(claim) || claim.targetSystemId !== parent.id)
    return undefined;
  const marker = claim.demotedAuto!;
  return {
    child: withClaim(
      {
        ...child,
        ...(marker.clearedLink && !child.variantOfId ? { variantOfId: parent.id } : {}),
      },
      {
        ...claim,
        status: "verified",
        ...(by === "analyst"
          ? // The marker stays open until the loop has recorded the overruling in the ledger.
            { review: { verdict: "confirmed" as const, by, at } }
          : { demotedAuto: { ...marker, revokedAt: at, revokedReason: reason.slice(0, 300) } }),
      },
      at,
    ),
    parent:
      marker.clearedListing && !parent.variantIds?.includes(child.id)
        ? { ...parent, variantIds: [...(parent.variantIds ?? []), child.id], updatedAt: at }
        : parent,
  };
}

/** An analyst confirmed a returned relation: the marker records that the return is over. */
export function settleRelationOverruled(child: Drone, claimId: string, at: string): Drone {
  const claim = child.relations!.find((r) => r.id === claimId)!;
  return withClaim(
    child,
    {
      ...claim,
      demotedAuto: {
        ...claim.demotedAuto!,
        revokedAt: at,
        revokedReason: "an analyst confirmed the relation",
      },
    },
    at,
  );
}

/**
 * Whether what returned the relation is gone: the catalogue's links, with the relation put back, no
 * longer contradict it, and storing it makes no cycle and no second parent. An entry whose own link
 * named another parent and now names none says nothing for this one: the archive or an analyst does. Nor
 * does one nothing tied, until a name or a maker does: two names in one sentence are often a list, so
 * reports that merely name both keep a link from being returned but never put it back.
 */
export function relationDemotionLapsed(
  child: Drone,
  claim: SystemRelationClaim,
  catalog: readonly Drone[],
): boolean {
  if (!relationDemotionInForce(claim)) return false;
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const parent = byId.get(claim.targetSystemId);
  if (!parent || (claim.demotedAuto!.ownParentId && !ownParent(child, byId))) return false;
  if (
    claim.demotedAuto!.together !== undefined &&
    !tiedTo(child, [parent, ...lineage(parent, catalog)])
  )
    return false;
  const back = restoreRelation(child, parent, claim.id, "", child.updatedAt ?? "");
  if (!back || contradiction(back.child, parent, byId)) return false;
  const { variantOfId: _own, ...bare } = child;
  void _own;
  return !relationProblem(bare, parent, "variant_of", catalog);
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
