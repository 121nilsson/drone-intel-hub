import type { CorrectionDecision, Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import {
  hasCorrectionProposal,
  replacementAgreement,
  replacementReading,
} from "@/entities/drone/correction-decisions";
import { expectedUnit } from "@/entities/drone/unit-policy";
import { convert } from "@/entities/normalization/units";
import {
  addAnalystClaim,
  addAnalystClaimWithIdentity,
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
import type { ClaimVerdict, CorrectionResponse } from "@/shared/contracts/catalog";
import { canonicalIdOf, storedGroup } from "@/shared/infra/catalog-view";
import { confirmedDrones, confirmedVersion, guardCatalogChange, type CatalogDeps } from "./shared";

type MovePlacement = { source: string; target: string };

const conflict = () =>
  new Error(
    "The claim or attribute changed, or matches more than one row. Refresh and check the selection.",
  );
const same = (a: unknown, b: unknown) => canonicalJsonStringify(a) === canonicalJsonStringify(b);

/**
 * A page shows a merge group as one system, so the id it sends is the kept entry's and the row it
 * names is the group's. The claim itself lives on whichever stored document holds it: this finds
 * that document and the row there, and restates the placement as that row's. Without a merge it
 * returns what it was given.
 */
function routeClaim(
  d: Pick<CatalogDeps, "drones">,
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  placement?: string,
) {
  const members = storedGroup(d.drones, droneId);
  if (members.length > 1) {
    const key = claimKey(claim);
    for (const member of members)
      for (const spec of member.specs)
        if (spec.claims.some((c) => claimKey(c) === key))
          return {
            droneId: member.id,
            specKey: spec.key,
            placement: placement === undefined ? undefined : specIdentity(spec),
          };
  }
  return { droneId, specKey, placement };
}

/**
 * The stored document of a group that holds the target row: `prefer` when it does (a move stays on
 * one document when it can), else the first member that does, the entry the group answers to first.
 * A merged entry shows every member's rows as its own, so the row a page names may live on any.
 */
function routeTarget(
  d: Pick<CatalogDeps, "drones">,
  groupId: string,
  targetSpecKey: string,
  prefer: string,
): string {
  const members = storedGroup(d.drones, groupId);
  if (members.length < 2) return prefer;
  const holds = (m: Drone) => !!uniqueSpec(m, targetSpecKey);
  const own = members.find((m) => m.id === prefer);
  if (own && holds(own)) return prefer;
  return members.find(holds)?.id ?? prefer;
}

/** The same as routeClaim for a move's two placements: the source row is routed, the target is the kept entry's. */
const routeMove = (
  d: Pick<CatalogDeps, "drones">,
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  placement?: MovePlacement,
) => {
  const routed = routeClaim(d, droneId, specKey, claim, placement?.source);
  return {
    droneId: routed.droneId,
    specKey: routed.specKey,
    placement: placement && { ...placement, source: routed.placement ?? placement.source },
  };
};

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

export function reviewSpecClaim(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  verdict: ClaimVerdict | null,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: string,
): Promise<Drone> {
  const r = routeClaim(d, droneId, specKey, claim, placement);
  return reviewSpecClaimStored(r.droneId, r.specKey, claim, verdict, d, at, r.placement);
}

async function reviewSpecClaimStored(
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

export function reviewCorrection(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  response: CorrectionResponse,
  d: Pick<CatalogDeps, "drones">,
  placement: string,
  at = new Date().toISOString(),
): Promise<Drone> {
  const r = routeClaim(d, droneId, specKey, claim, placement);
  return reviewCorrectionStored(r.droneId, r.specKey, claim, response, d, r.placement!, at);
}

async function reviewCorrectionStored(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  response: CorrectionResponse,
  d: Pick<CatalogDeps, "drones">,
  placement: string,
  at = new Date().toISOString(),
): Promise<Drone> {
  const proposal = claim.autoCorrection;
  if (!claim.id || !proposal || claim.review || claim.movedFrom) throw conflict();
  const original = { droneId, claimId: claim.id, placement };
  const { outcome } = response;
  const input =
    outcome === "accept_proposal" && hasCorrectionProposal(proposal)
      ? [proposal.value, proposal.unit].filter((part) => part !== undefined).join(" ")
      : outcome === "enter_replacement"
        ? response.value.trim()
        : "";
  const replaces = outcome === "accept_proposal" || outcome === "enter_replacement";
  if (replaces && !input) throw new Error("Enter a valid replacement figure.");

  return confirmedDrones(d.drones).edit(droneId, (base) => {
    const found = locateClaim(base, specKey, claim);
    if (
      !found ||
      specIdentity(found.spec) !== placement ||
      base.specs.filter((s) => specIdentity(s) === placement).length !== 1
    )
      throw conflict();

    const { spec, claim: current } = found;
    const revision = claim.correctionRevision ?? 0;
    const expected = current.review
      ? {
          ...claim,
          review: current.review,
          correctionRevision: revision + 1,
        }
      : claim;
    if (!same(current, expected)) throw conflict();

    const added = replaces ? addAnalystClaimWithIdentity(base, spec, input, at) : undefined;
    const replacement = added?.claim;
    const reading = replacement && replacementReading(replacement);
    const unit = expectedUnit(spec);
    if (
      replaces &&
      (!replacement ||
        (!replacement.normalized &&
          (!Number.isFinite(replacement.value) ||
            !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(input))) ||
        (unit &&
          reading?.unit &&
          reading.unit !== unit &&
          convert(1, reading.unit, unit) === undefined) ||
        (outcome === "accept_proposal" &&
          proposal.unit &&
          replacementAgreement(proposal, reading!) !== true))
    )
      throw new Error("Enter a valid replacement figure with a compatible unit.");

    const decision: CorrectionDecision = {
      version: 1,
      outcome,
      original,
      proposal,
      ...(replacement?.id ? { replacement: { id: replacement.id, ...reading } } : {}),
      ...(replacement && "sourceChecked" in response && response.sourceChecked === true
        ? { sourceChecked: true }
        : {}),
    };
    const issue =
      ("issue" in response ? response.issue : undefined) ??
      (proposal.kind === "unit" ? "unit" : "value");
    const review = {
      ...(outcome === "confirm_original"
        ? { verdict: "confirmed" as const }
        : { verdict: "rejected" as const, issue }),
      at,
      by: "analyst" as const,
      correctionDecision: decision,
    };
    if (current.review) {
      // An identical submission after the first commit must reuse the confirmed replacement.
      const savedId = current.review.correctionDecision?.replacement?.id;
      const savedDecision = {
        ...decision,
        ...(decision.replacement && savedId
          ? { replacement: { ...decision.replacement, id: savedId } }
          : {}),
      };
      if (
        !same(current.review, {
          ...review,
          at: current.review.at,
          correctionDecision: savedDecision,
        })
      )
        throw conflict();
      if (replacement) {
        const saved = savedId && locateClaim(base, specKey, { ...replacement, id: savedId });
        const savedAt = current.review.at;
        if (
          !saved ||
          saved.spec !== spec ||
          !same(saved.claim, {
            ...replacement,
            id: savedId,
            date: savedAt,
            review: { verdict: "confirmed", by: "analyst", at: savedAt },
          })
        )
          throw conflict();
      }
      return base;
    }
    const next = reviewClaim(added?.drone ?? base, specKey, current, review);
    if (!next) throw conflict();
    return next;
  });
}

export function moveSpecClaim(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  targetSpecKey: string,
  figure: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: MovePlacement,
): Promise<Drone> {
  const r = routeMove(d, droneId, specKey, claim, placement);
  // Within one merged entry the target row can sit on another member: the figure then moves
  // between the two stored documents, the way a move to another system does, and undoes the same way.
  const holder = routeTarget(d, droneId, targetSpecKey, r.droneId);
  if (holder !== r.droneId)
    return moveSpecClaimToSystemStored(
      r.droneId,
      r.specKey,
      claim,
      holder,
      targetSpecKey,
      figure,
      d,
      at,
      r.placement,
    );
  return moveSpecClaimStored(
    r.droneId,
    r.specKey,
    claim,
    targetSpecKey,
    figure,
    d,
    at,
    r.placement,
  );
}

async function moveSpecClaimStored(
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

export function moveSpecClaimToSystem(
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
  const r = routeMove(d, droneId, specKey, claim, placement);
  const target = canonicalIdOf(d.drones, targetDroneId);
  return moveSpecClaimToSystemStored(
    r.droneId,
    r.specKey,
    claim,
    routeTarget(d, target, targetSpecKey, target),
    targetSpecKey,
    figure,
    d,
    at,
    r.placement,
  );
}

async function moveSpecClaimToSystemStored(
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

export function undoSpecClaimToSystem(
  droneId: string,
  specKey: string,
  claim: SpecClaim,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
  placement?: string,
): Promise<Drone> {
  const r = routeClaim(d, droneId, specKey, claim, placement);
  return undoSpecClaimToSystemStored(r.droneId, r.specKey, claim, d, at, r.placement);
}

async function undoSpecClaimToSystemStored(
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
