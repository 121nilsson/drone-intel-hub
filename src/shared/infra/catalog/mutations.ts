import type { CatalogMutations } from "@/shared/contracts/catalog";
import type { CatalogDeps } from "./shared";
import { mergeDrones, unmergeDrone } from "./merge";
import { removalImpact, removeDrone } from "./removal";
import { restoreEntry } from "./retirement";
import {
  restoreComponent,
  restoreCounterpart,
  restoreDealLinks,
  restoreEventDate,
  restoreOperator,
  restorePayload,
  restoreStartingLabels,
} from "./repair-restore";
import {
  declineRelation,
  linkSystems,
  restoreRelation,
  reviewRelation,
  unlinkSystems,
} from "./relations";
import { setOrigin } from "./origin";
import { splitVariant } from "./split";
import { markDistinct, setFlightProfile, setScope, setSystemClass } from "./classification";
import {
  addManualSpecClaim,
  moveSpecClaim,
  moveSpecClaimToSystem,
  reviewCorrection,
  reviewSpecClaim,
  undoSpecClaimToSystem,
} from "./claims";
import {
  dropSpecKey,
  renameSpecKey,
  restoreSpecKey,
  specKeyClaims,
  withdrawSpecKey,
} from "./spec-keys";
import {
  addAnalystAlias,
  moveAliasToSystem,
  returnSetAsideAlias,
  reviewAliasClaim,
  undoAliasMoveFromSystem,
} from "./aliases";

/**
 * Binds the catalog operations to a set of repositories, so a page asks for "merge these two
 * entries" instead of assembling the repositories the operation happens to need.
 */
export function createCatalogMutations(d: CatalogDeps): CatalogMutations {
  return {
    merge: (keepId, mergeId, reason) => mergeDrones(keepId, mergeId, d, reason),
    unmerge: (donorId) => unmergeDrone(donorId, d),
    restoreEntry: (id) => restoreEntry(id, d),
    restorePayload: (droneId, observation) => restorePayload(droneId, observation, d),
    restoreComponent: (droneId, part) => restoreComponent(droneId, part, d),
    restoreOperator: (droneId, code) => restoreOperator(droneId, code, d),
    restoreStartingLabels: (droneId, labels) => restoreStartingLabels(droneId, labels, d),
    restoreEventDate: (droneId, dated) => restoreEventDate(droneId, dated, d),
    restoreDealLinks: (dealId, links) => restoreDealLinks(dealId, links, d),
    restoreCounterpart: (droneId, otherId) => restoreCounterpart(droneId, otherId, d),
    removalImpact: (id) => removalImpact(id, d),
    remove: (id) => removeDrone(id, d),
    addSpecClaim: (droneId, spec, existing) => addManualSpecClaim(droneId, spec, existing, d),
    reviewClaim: (droneId, specKey, claim, verdict, placement) =>
      reviewSpecClaim(droneId, specKey, claim, verdict, d, undefined, placement),
    reviewCorrection: (droneId, specKey, claim, response, placement) =>
      reviewCorrection(droneId, specKey, claim, response, d, placement),
    moveClaim: (droneId, specKey, claim, targetSpecKey, figure, placement) =>
      moveSpecClaim(droneId, specKey, claim, targetSpecKey, figure ?? "", d, undefined, placement),
    moveClaimToSystem: (droneId, specKey, claim, targetDroneId, targetSpecKey, figure, placement) =>
      moveSpecClaimToSystem(
        droneId,
        specKey,
        claim,
        targetDroneId,
        targetSpecKey,
        figure ?? "",
        d,
        undefined,
        placement,
      ),
    undoMoveClaimToSystem: (droneId, specKey, claim, placement) =>
      undoSpecClaimToSystem(droneId, specKey, claim, d, undefined, placement),
    reviewAlias: (droneId, claimId, verdict) => reviewAliasClaim(droneId, claimId, verdict, d),
    returnAlias: (droneId, claimId) => returnSetAsideAlias(droneId, claimId, d),
    addAlias: (droneId, alias) => addAnalystAlias(droneId, alias, d),
    withdrawSpecKey: (key) => withdrawSpecKey(key, d),
    renameSpecKey: (key, label) => renameSpecKey(key, label, d),
    specKeyClaims: (key) => specKeyClaims(key, d),
    dropSpecKey: (key) => dropSpecKey(key, d),
    restoreSpecKey: (dropped) => restoreSpecKey(dropped, d),
    moveAlias: (sourceDroneId, claimId, targetDroneId) =>
      moveAliasToSystem(sourceDroneId, claimId, targetDroneId, d),
    undoMoveAlias: (sourceDroneId, claimId) => undoAliasMoveFromSystem(sourceDroneId, claimId, d),
    linkSystems: (sourceId, targetId, kind, role) => linkSystems(sourceId, targetId, kind, d, role),
    unlinkSystems: (sourceId, targetId) => unlinkSystems(sourceId, targetId, d),
    reviewRelation: (droneId, claimId, verdict, notes) =>
      reviewRelation(droneId, claimId, verdict, d, notes),
    restoreRelation: (droneId, claimId) => restoreRelation(droneId, claimId, d),
    setSystemClass: (droneId, systemClass) => setSystemClass(droneId, systemClass, d),
    setScope: (droneId, scope) => setScope(droneId, scope, d),
    setFlightProfile: (droneId, profile) => setFlightProfile(droneId, profile, d),
    declineRelation: (sourceId, targetId, kind) => declineRelation(sourceId, targetId, kind, d),
    markDistinct: (aId, bId) => markDistinct(aId, bId, d),
    setOrigin: (droneId, origin) => setOrigin(droneId, origin, d),
    splitVariant: (droneId, aliasClaimIds, claims) =>
      splitVariant(droneId, aliasClaimIds, claims, d),
  };
}
