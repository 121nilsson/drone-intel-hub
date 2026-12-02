import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import {
  addAnalystClaim,
  claimKey,
  fileMovedClaim,
  locateClaim,
  markClaimMovedToSystem,
  moveClaim,
  movedCopy,
  originalMoveReview,
  removeMovedClaim,
  reviewClaim,
  specIdentity,
  systemMoveId,
  uniqueSpec,
} from "@/entities/drone/claim-review";
import type { ClaimVerdict } from "@/shared/contracts/catalog";
import { confirmedDrones, confirmedVersion, guardCatalogChange, type CatalogDeps } from "./shared";

type MovePlacement = { source: string; target: string };

const conflict = () =>
  new Error(
    "The claim or attribute changed, or matches more than one row. Refresh and check the selection.",
  );
const same = (a: unknown, b: unknown) => canonicalJsonStringify(a) === canonicalJsonStringify(b);

function selectedClaim(base: Drone | undefined, specKey: string, claim: SpecClaim) {
  const found = base && locateClaim(base, specKey, claim);
  if (!found || !same(found.claim, claim)) throw conflict();
  return found.spec;
}

function requireSpec(base: Drone | undefined, key: string, expected?: SpecAttribute) {
  const spec = base && uniqueSpec(base, key);
  if (!spec || (expected && specIdentity(spec) !== specIdentity(expected))) throw conflict();
  return spec;
}

function checkPlacement(spec: SpecAttribute, expected?: string) {
  if (expected !== undefined && specIdentity(spec) !== expected) throw conflict();
}

export async function reviewSpecClaim(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  verdict: ClaimVerdict | null,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: string,
): Promise<Drone> {
  const original = selectedClaim(d.drones.get(droneId), specKey, claim);
  checkPlacement(original, placement);
  return confirmedDrones(d.drones).edit(droneId, (base) => {
    const spec = selectedClaim(base, specKey, claim);
    if (specIdentity(spec) !== specIdentity(original)) throw conflict();
    if (claim.review?.movedToDroneId || (claim.review?.movedTo && verdict)) throw conflict();
    let next = reviewClaim(
      base,
      specKey,
      claim,
      verdict
        ? {
            verdict: verdict.verdict,
            ...(verdict.verdict === "rejected" ? { issue: verdict.issue } : {}),
            at,
            by: "analyst",
          }
        : null,
      at,
    );
    if (next && verdict?.verdict === "rejected" && verdict.correctValue?.trim()) {
      next = addAnalystClaim(next, spec, verdict.correctValue, at);
    }
    if (!next) throw conflict();
    return next;
  });
}

export async function addManualSpecClaim(
  droneId: string,
  spec: SpecAttribute,
  existing: boolean,
  d: Pick<CatalogDeps, "drones">,
): Promise<Drone> {
  const claim = spec.claims[0];
  if (!claim?.id || spec.claims.length !== 1) throw conflict();
  return confirmedDrones(d.drones).edit(droneId, (base) => {
    const known = base.specs.flatMap((s) => s.claims.filter((c) => c.id === claim.id));
    const rows = base.specs.filter((s) => specIdentity(s) === specIdentity(spec));
    if (
      known.length === 1 &&
      rows.length === 1 &&
      rows[0]!.claims.includes(known[0]!) &&
      same(known[0], claim)
    )
      return base;
    if (
      known.length ||
      (existing ? rows.length !== 1 : base.specs.some((s) => s.key === spec.key))
    ) {
      throw conflict();
    }
    return {
      ...base,
      specs: existing
        ? base.specs.map((s) => (s === rows[0] ? { ...s, claims: [...s.claims, claim] } : s))
        : [...base.specs, spec],
      updatedAt: claim.date,
    };
  });
}

/** Map the analyst's decision about a correction onto the ordinary claim review. */
export function verdictForCorrection(claim: SpecClaim, accept: boolean): ClaimVerdict | null {
  const fix = claim.autoCorrection;
  if (!fix) return null;
  if (!accept) return { verdict: "confirmed" };
  if (fix.kind === "implausible" || fix.value === undefined)
    return { verdict: "rejected", issue: "value" };
  return {
    verdict: "rejected",
    issue: "unit",
    correctValue: fix.unit ? String(fix.value) + " " + fix.unit : String(fix.value),
  };
}

export async function moveSpecClaim(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  targetSpecKey: string,
  figure: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: MovePlacement,
): Promise<Drone> {
  const original = d.drones.get(droneId);
  const sourceSpec = original && locateClaim(original, specKey, claim)?.spec;
  const targetSpec = requireSpec(original, targetSpecKey);
  if (!sourceSpec) throw conflict();
  checkPlacement(sourceSpec, placement?.source);
  checkPlacement(targetSpec, placement?.target);
  return confirmedDrones(d.drones).edit(droneId, (base) => {
    const found = locateClaim(base, specKey, claim);
    if (!found || specIdentity(found.spec) !== specIdentity(sourceSpec)) throw conflict();
    requireSpec(base, targetSpecKey, targetSpec);
    const next = moveClaim(base, specKey, claim, targetSpecKey, figure, at);
    if (
      !next ||
      (!same(found.claim, claim) &&
        (next !== base || !same({ ...found.claim, review: claim.review }, claim)))
    )
      throw conflict();
    return next;
  });
}

export async function moveSpecClaimToSystem(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  targetDroneId: string,
  targetSpecKey: string,
  figure: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: MovePlacement,
): Promise<Drone> {
  const source = d.drones.get(droneId);
  const target = d.drones.get(targetDroneId);
  const sourceSpec = source && locateClaim(source, specKey, claim)?.spec;
  const targetSpec = requireSpec(target, targetSpecKey);
  if (droneId === targetDroneId || !sourceSpec) throw conflict();
  checkPlacement(sourceSpec, placement?.source);
  checkPlacement(targetSpec, placement?.target);
  const key = claimKey(claim);
  const edit = confirmedDrones(d.drones);
  const guarded = guardCatalogChange(edit);
  const prepareSource = (fresh: Drone, movedAt = at) => {
    const next = markClaimMovedToSystem(
      fresh,
      specKey,
      claim,
      targetDroneId,
      targetSpecKey,
      movedAt,
    );
    const found = locateClaim(fresh, specKey, claim);
    if (
      !next ||
      !found ||
      specIdentity(found.spec) !== specIdentity(sourceSpec) ||
      (!same(found.claim, claim) &&
        (next !== fresh || !same({ ...found.claim, review: claim.review }, claim)))
    ) {
      throw conflict();
    }
    return next;
  };
  const currentSource = (await edit.read(droneId))?.doc;
  if (!currentSource) throw conflict();
  prepareSource(currentSource);
  const destination = await edit.edit(targetDroneId, (fresh) => {
    requireSpec(fresh, targetSpecKey, targetSpec);
    const filed = fileMovedClaim(fresh, targetSpecKey, claim, droneId, key, figure, at);
    if (!filed) throw conflict();
    return filed;
  });
  try {
    const copy = movedCopy(
      destination,
      targetSpecKey,
      key,
      systemMoveId(key, targetDroneId, targetSpecKey),
      droneId,
    );
    if (
      copy.state !== "found" ||
      !copy.claim.review ||
      !originalMoveReview(copy.claim, copy.claim.review.at)
    )
      throw conflict();
    const prerequisite = await confirmedVersion(edit, destination);
    const current = await edit.read(droneId);
    if (!current) throw conflict();
    const replacement = prepareSource(current.doc, copy.claim.review.at);
    if (replacement !== current.doc) await guarded({ current, prerequisite, replacement });
    return replacement;
  } catch (error) {
    throw new Error(
      "The destination copy was saved. The source verdict could not be confirmed. Retry with the same selection.",
      { cause: error },
    );
  }
}

export async function undoSpecClaimToSystem(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: string,
): Promise<Drone> {
  const source = d.drones.get(droneId);
  const sourceSpec = source && locateClaim(source, specKey, claim)?.spec;
  const key = claimKey(claim);
  const review = claim.review;
  if (!sourceSpec || !review?.movedToDroneId || !review.movedTo) throw conflict();
  checkPlacement(sourceSpec, placement);
  const targetDroneId = review.movedToDroneId;
  const targetSpecKey = review.movedTo;
  const moveId = review.moveId;
  const edit = confirmedDrones(d.drones);
  const guarded = guardCatalogChange(edit);
  const target = await edit.read(targetDroneId);
  if (!target) throw conflict();
  const copy = movedCopy(target.doc, targetSpecKey, key, moveId, droneId);
  if (copy.state === "ambiguous") throw conflict();
  if (copy.state === "absent" && !moveId) throw conflict();
  if (copy.state === "found" && !originalMoveReview(copy.claim, review.at)) throw conflict();
  const sourceRestored = await edit.edit(droneId, (fresh) => {
    const found = locateClaim(fresh, specKey, claim);
    if (!found || specIdentity(found.spec) !== specIdentity(sourceSpec)) throw conflict();
    if (!found.claim.review && same(found.claim, { ...claim, review: undefined })) return fresh;
    if (!same(found.claim, claim)) throw conflict();
    const next = reviewClaim(fresh, specKey, claim, null, at);
    if (!next) throw conflict();
    return next;
  });
  if (copy.state === "absent") return sourceRestored;
  try {
    const prerequisite = await confirmedVersion(edit, sourceRestored);
    const replacement = removeMovedClaim(target.doc, droneId, key, targetSpecKey, at, moveId);
    if (!replacement) throw conflict();
    await guarded({ current: target, prerequisite, replacement });
  } catch (error) {
    throw new Error(
      "The source verdict was cleared. Removal of the filed copy could not be confirmed. Retry undo.",
      { cause: error },
    );
  }
  return sourceRestored;
}
