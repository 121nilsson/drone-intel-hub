import type { Drone } from "@/entities/drone/types";
import { canonicalIdOf, catalogueOf, storedGroup } from "@/shared/infra/catalog-view";
import { confirmedDrones, type CatalogDeps } from "./shared";

/**
 * Whether an entry holds the record of a merge made before merges were redirects: those hard
 * merges deleted their donor, so this event on the kept entry is all that is left of them.
 */
export function mergeRecorded(drone: Drone, donorId: string) {
  return drone.evolution.some(
    (event) => event.source === "catalog-merge" && event.mergedFromId === donorId,
  );
}

/**
 * Merge as a redirect: the donor's group is retired into the kept entry's group by setting
 * `mergedInto` on one stored document. Nothing is moved or deleted, so `unmergeDrone` undoes it
 * exactly, and every claim stays on the document it was filed on (see identity-group.ts).
 * Returns the kept entry as readers see it, undefined when either id is unknown or they are the
 * same entry.
 */
export async function mergeDrones(
  keepId: string,
  mergeId: string,
  d: Pick<CatalogDeps, "drones"> & Partial<CatalogDeps>,
  reason?: string,
): Promise<Drone | undefined> {
  if (keepId === mergeId) return undefined;
  const storage = confirmedDrones(d.drones);
  const [keep, donor] = await Promise.all([storage.read(keepId), storage.read(mergeId)]);
  // A retry of a merge made before merges were redirects: the donor is gone and the kept entry
  // holds the record, so the merge stands and the answer is the kept entry.
  if (keep && !donor && mergeRecorded(keep.doc, mergeId))
    return catalogueOf(d.drones).find((x) => x.id === canonicalIdOf(d.drones, keepId));
  if (!keep || !donor) return undefined;
  const keepRoot = canonicalIdOf(d.drones, keepId);
  const donorRoot = canonicalIdOf(d.drones, mergeId);
  const view = () => catalogueOf(d.drones).find((x) => x.id === keepRoot);
  if (keepRoot === donorRoot) return view();
  // "Different systems" is an analyst's verdict, from either side and for any member of either
  // group; a merge never overrides it.
  const keeping = storedGroup(d.drones, keepId);
  for (const a of storedGroup(d.drones, mergeId))
    for (const b of keeping)
      if (a.distinctFrom?.includes(b.id) || b.distinctFrom?.includes(a.id))
        throw new Error(
          `${b.name} and ${a.name} are marked as different systems, so they were not merged.`,
        );
  const at = new Date().toISOString();
  await storage.edit(donorRoot, (fresh) => {
    if (fresh.mergedInto === keepRoot) return fresh;
    if (fresh.mergedInto)
      throw new Error(`${fresh.name} was merged into another entry meanwhile. Refresh and retry.`);
    return {
      ...fresh,
      mergedInto: keepRoot,
      mergedAt: at,
      mergedBy: "analyst",
      ...(reason ? { mergeReason: reason } : {}),
      updatedAt: at,
    };
  });
  return view();
}

/**
 * Undo a merge: clear the redirect on a merged-away entry. It becomes its own entry again with
 * every claim it held; entries merged into it before stay with it. Claims filed on the kept entry
 * since the merge stay there. Returns the restored document, undefined when it was not merged.
 */
export async function unmergeDrone(
  donorId: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Promise<Drone | undefined> {
  const storage = confirmedDrones(d.drones);
  const row = await storage.read(donorId);
  if (!row?.doc.mergedInto) return undefined;
  return storage.edit(donorId, (fresh) => {
    if (!fresh.mergedInto) return fresh;
    const mergedInto = fresh.mergedInto;
    const { mergedInto: _into, mergedAt, mergedBy, mergeReason, ...rest } = fresh;
    void [_into, mergeReason];
    const auto = mergedBy === "auto";
    return {
      ...rest,
      // An analyst undoing an automatic merge rejects that pair for good: the merge gate reads
      // `mergeReview`, and the identity loop writes the ledger event from `mergeUndone`.
      ...(auto
        ? {
            mergeReview: {
              verdict: "rejected" as const,
              at,
              by: "analyst" as const,
              with: mergedInto,
            },
            ...(fresh.mergeAuto
              ? {
                  mergeAuto: {
                    ...fresh.mergeAuto,
                    revokedAt: at,
                    revokedReason: "an analyst undid it",
                  },
                }
              : {}),
          }
        : {}),
      // The claims that reached the kept entry since the merge may belong here: the loop hands
      // their posts back for re-reading and then removes this marker (merge-promotion.server.ts).
      mergeUndone: {
        at,
        by: "analyst" as const,
        from: mergedInto,
        ...(mergedAt ? { mergedAt } : {}),
        ...(mergedBy ? { mergedBy } : {}),
        ...(auto ? { unrecorded: true } : {}),
      },
      updatedAt: at,
    };
  });
}
