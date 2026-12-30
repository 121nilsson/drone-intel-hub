import type { Drone } from "@/entities/drone/types";
import { aliasFold } from "@/entities/drone/alias-policy";
import { locateClaim, uniqueSpec } from "@/entities/drone/claim-review";
import { systemSlug } from "@/entities/drone/name-key";
import { variantEntry, type SplitClaim } from "@/entities/drone/variant-split";
import { moveAliasToSystem } from "./aliases";
import { moveSpecClaimToSystem } from "./claims";
import { linkSystems } from "./relations";
import { catalogueOf, storedGroup } from "@/shared/infra/catalog-view";
import { confirmedDrones, guardCatalogChange, type CatalogDeps } from "./shared";

/** A new id in the promote form, `<slug>-<4 hex>`, free in the catalogue. */
function freshId(name: string, taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `${systemSlug(name)}-${crypto.randomUUID().slice(0, 4)}`;
    if (!taken.has(id)) return id;
  }
}

/** See CatalogMutations.splitVariant. */
export async function splitVariant(
  droneId: string,
  aliasClaimIds: readonly string[],
  claims: readonly SplitClaim[],
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Promise<Drone | undefined> {
  // A merge group is one system to the analyst: its claims and aliases may sit on any member.
  const members = storedGroup(d.drones, droneId);
  const parent = members[0];
  const named = members.flatMap((m) => m.aliasClaims ?? []).find((c) => c.id === aliasClaimIds[0]);
  if (!parent || !named) return undefined;
  // The name of an entry merged into this one: that entry still exists, and a second one is not made.
  const fold = aliasFold(named.alias);
  const merged = members.slice(1).find((m) => aliasFold(m.name) === fold);
  if (merged)
    throw new Error(
      `${merged.name} is an entry merged into this one. Unmerge it instead of splitting it out.`,
    );
  const shown = catalogueOf(d.drones).find((x) => x.id === parent.id) ?? parent;
  if (
    claims.some(
      ({ specKey, claim }) => !locateClaim(shown, specKey, claim) || !uniqueSpec(shown, specKey),
    )
  ) {
    throw new Error("A selected claim or attribute is ambiguous. No variant was created.");
  }
  const id = freshId(named.alias, new Set(d.drones.list().map((x) => x.id)));
  const specKeys = [...new Set(claims.map((c) => c.specKey))];
  const storage = confirmedDrones(d.drones);
  if (claims.length) guardCatalogChange(storage);
  await storage.create(variantEntry(parent, named.alias, id, specKeys, at));

  // Each step is the ordinary analyst move, so each is undone the ordinary way ("Return").
  for (const aliasId of aliasClaimIds) moveAliasToSystem(parent.id, aliasId, id, d, at);
  for (const { specKey, claim } of claims)
    await moveSpecClaimToSystem(parent.id, specKey, claim, id, specKey, "", d, at);
  linkSystems(id, parent.id, "variant_of", d, undefined, at);
  return d.drones.get(id);
}
