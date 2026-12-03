import { correctionKey, detectCorrection, sameFinding } from "@/entities/drone/auto-correction";
import type { AutoCorrection, ClaimReview, Drone, SpecClaim } from "@/entities/drone/types";
import type { DroneRepository } from "@/shared/contracts/repository";
import { tallyBy, trustState, type TrustState, type TrustTally } from "./earned-trust";

export interface CorrectionTrust extends TrustTally {
  state: TrustState;
}

/**
 * Whether the analyst reached the corrector's verdict. Rejecting the figure agrees, except in
 * two cases: a unit fix on a figure about another system or about another attribute would have
 * applied a wrong value. An implausible figure agrees either way - it cannot stand on this
 * attribute whether the analyst called the number wrong or called the attribute wrong.
 */
function agrees(fix: AutoCorrection, review: ClaimReview): boolean {
  if (review.verdict === "confirmed") return false;
  if (fix.kind === "implausible") return true;
  return review.issue !== "system" && review.issue !== "attribute";
}

/** Historical analyst agreement per kind of correction, for descriptive reporting. */
export function correctionTrust(drones: readonly Drone[]): Map<string, CorrectionTrust> {
  const claims = drones.flatMap((d) => d.specs.flatMap((s) => s.claims));
  const tally = tallyBy(claims, (c) =>
    c.review && c.autoCorrection
      ? { category: correctionKey(c.autoCorrection), agreed: agrees(c.autoCorrection, c.review) }
      : null,
  );
  return new Map([...tally].map(([k, t]) => [k, { ...t, state: trustState(t) }]));
}

export interface AutoCorrectReport {
  /** New findings. */
  proposed: number;
  /** Pending findings that no longer match. */
  withdrawn: number;
}

function without(c: SpecClaim): SpecClaim {
  const next = { ...c };
  delete next.autoCorrection;
  return next;
}

/** Refresh pending proposals while automatic application is disabled. */
export function autoCorrect(
  drones: DroneRepository,
  opts: { now?: number } = {},
): AutoCorrectReport {
  const rep: AutoCorrectReport = { proposed: 0, withdrawn: 0 };
  const at = new Date(opts.now ?? Date.now()).toISOString();
  const all = drones.list();
  for (const drone of all) {
    let changed = false;
    const specs = drone.specs.map((s) => {
      let specChanged = false;
      const claims = s.claims.map((c, i) => {
        const prev = c.autoCorrection;
        // The finding is the only surviving application record on some older claims.
        if (c.review || prev?.applied === true) return c;
        const found = detectCorrection(s, i, at, drone.flightProfile);
        if (!found) {
          if (!prev) return c;
          specChanged = true;
          rep.withdrawn++;
          return without(c);
        }
        const same = sameFinding(prev, found);
        if (same && prev?.applied === false) return c;
        specChanged = true;
        if (!same) rep.proposed++;
        return {
          ...c,
          autoCorrection: { ...found, applied: false, at: same && prev ? prev.at : at },
        };
      });
      if (!specChanged) return s;
      changed = true;
      return { ...s, claims };
    });
    if (changed) drones.upsert({ ...drone, specs, updatedAt: at });
  }
  return rep;
}
