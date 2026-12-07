import { catalogNames } from "./catalog-names";
import { canonicalId, groupMembers } from "./identity-group";
import { mentionsName } from "./name-key";
import type { Drone } from "./types";
import type { ReplayTargets } from "./claim-lineage";

/**
 * The posts to read again when a merge is undone. A merge moves no claim, so the undo returns
 * every claim the donor held. What is left on the keeper's side are the claims filed there since
 * the merge, and those whose quote names only the donor's names were filed there because of the
 * merge: they belong to the donor. Everything else stays where it is.
 *
 * Claims carry the report's date, not the time they were filed, so "since the merge" is the
 * report's date: a report dated before the merge that was only read after it stays where it is.
 * Pure; the caller hands the posts to the pipeline.
 */
export function mergeRefileTargets(
  stored: readonly Drone[],
  donorId: string,
  from: string,
  mergedAt: string | undefined,
): ReplayTargets {
  const since = Date.parse(mergedAt ?? "");
  const byId = new Map(stored.map((d) => [d.id, d]));
  const donorRoot = canonicalId(donorId, byId);
  const keeperRoot = canonicalId(from, byId);
  if (Number.isNaN(since) || donorRoot === keeperRoot) return { claimIds: [], dispatchIds: [] };

  const namesOf = (members: readonly Drone[]) => [...new Set(members.flatMap(catalogNames))];
  const donorNames = namesOf(groupMembers(donorRoot, stored));
  const keeperMembers = groupMembers(keeperRoot, stored);
  const keeperNames = new Set(namesOf(keeperMembers).map((n) => n.toLowerCase()));
  const donorOnly = donorNames.filter((n) => !keeperNames.has(n.toLowerCase()));
  if (!donorOnly.length) return { claimIds: [], dispatchIds: [] };

  const claimIds: string[] = [];
  const dispatches = new Set<string>();
  for (const member of keeperMembers)
    for (const spec of member.specs)
      for (const claim of spec.claims) {
        const quote = claim.evidence ?? "";
        const date = Date.parse(claim.date);
        if (!claim.sourceId || !quote || Number.isNaN(date) || date < since) continue;
        if (keeperNames.size && [...keeperNames].some((n) => mentionsName(quote, n))) continue;
        if (!donorOnly.some((n) => mentionsName(quote, n))) continue;
        if (claim.id) claimIds.push(claim.id);
        dispatches.add(claim.sourceId);
      }
  return { claimIds, dispatchIds: [...dispatches] };
}
