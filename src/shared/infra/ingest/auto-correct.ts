import { correctionKey, detectCorrection, sameFinding } from "@/entities/drone/auto-correction";
import { claimKey } from "@/entities/drone/claim-review";
import type { AutoCorrection, ClaimReview, Drone, SpecClaim } from "@/entities/drone/types";
import type { DroneRepository } from "@/shared/contracts/repository";
import { tallyBy, trustState, type TrustState, type TrustTally } from "./earned-trust";

/**
 * Runs the deterministic corrector (entities/drone/auto-correction.ts) over the catalog after
 * each sync. Free - no model is asked - so it covers every claim on every run, and it runs before
 * the contradiction check: a unit slip it settles is no longer a dispute to spend a call on.
 *
 * Every finding is applied, recomputed here every run. No analyst has to vouch for a kind first:
 * the finding is deterministic, it never rewrites the claim's value, and it is un-applied on the
 * next run once it stops holding. Its evidence is one of two:
 *
 * - Other sources. A unit slip the other outlets expose (`unit:consensus`): at least two
 *   independent outlets agree on a figure, the claim differs from it by exactly a unit factor,
 *   and the claim's own text does not state the recorded figure (detectCorrection checks all
 *   three).
 * - Physical bounds. A lone figure outside the attribute's bounds, read in the unit that brings
 *   it inside (`unit:bounds`), or set aside as impossible (`implausible:bounds`).
 *
 * Analysts are the brake, not the gate: a kind they distrust (earned-trust.ts) is never applied,
 * whatever the evidence. A kind that becomes distrusted, or a finding that stops matching, is
 * un-applied on the next run, which is the rollback; every
 * apply and un-apply is returned in `changes` so the caller can write it to the ledger. A claim
 * an analyst has ruled on is left exactly as it is, because the finding on it is what that
 * agreement is measured on.
 */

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

/** Analyst agreement per kind of correction (correctionKey), from claims both have judged. */
export function correctionTrust(drones: readonly Drone[]): Map<string, CorrectionTrust> {
  const claims = drones.flatMap((d) => d.specs.flatMap((s) => s.claims));
  const tally = tallyBy(claims, (c) =>
    c.review && c.autoCorrection
      ? { category: correctionKey(c.autoCorrection), agreed: agrees(c.autoCorrection, c.review) }
      : null,
  );
  return new Map([...tally].map(([k, t]) => [k, { ...t, state: trustState(t) }]));
}

/** One finding that consensus started or stopped using, for the decision ledger. */
export interface CorrectionChange {
  action: "applied" | "unapplied";
  droneId: string;
  droneName: string;
  specKey: string;
  claimKey: string;
  source: string;
  /** The claim's value as written, which a correction never changes. */
  recorded: number | string;
  finding: AutoCorrection;
}

export interface AutoCorrectReport {
  /** New findings. */
  proposed: number;
  /** Findings consensus now uses that it did not before. */
  applied: number;
  /** Findings gone, or no longer applied. */
  withdrawn: number;
  changes: CorrectionChange[];
}

/**
 * Whether a finding has a second witness among the sources: a unit slip that independent outlets
 * expose. The other kinds rest on the physical bounds alone. Both are applied; this is what the
 * ledger and the review queue show as the finding's evidence.
 */
export const evidenceBacked = (fix: Pick<AutoCorrection, "kind" | "basis">): boolean =>
  fix.kind === "unit" && fix.basis === "consensus";

function without(c: SpecClaim): SpecClaim {
  const next = { ...c };
  delete next.autoCorrection;
  return next;
}

export function autoCorrect(
  drones: DroneRepository,
  opts: { now?: number; apply?: boolean } = {},
): AutoCorrectReport {
  const rep: AutoCorrectReport = { proposed: 0, applied: 0, withdrawn: 0, changes: [] };
  const at = new Date(opts.now ?? Date.now()).toISOString();
  const all = drones.list();
  const trust = correctionTrust(all);
  for (const drone of all) {
    let changed = false;
    const specs = drone.specs.map((s) => {
      let specChanged = false;
      const claims = s.claims.map((c, i) => {
        if (c.review) return c;
        const prev = c.autoCorrection;
        const note = (action: CorrectionChange["action"], finding: AutoCorrection) =>
          rep.changes.push({
            action,
            droneId: drone.id,
            droneName: drone.name,
            specKey: s.key,
            claimKey: claimKey(c),
            source: c.source,
            recorded: c.value,
            finding,
          });
        const found = detectCorrection(s, i, at, drone.flightProfile);
        if (!found) {
          if (!prev) return c;
          specChanged = true;
          rep.withdrawn++;
          if (prev.applied) note("unapplied", prev);
          return without(c);
        }
        const state = trust.get(correctionKey(found))?.state;
        const applied = opts.apply !== false && state !== "distrusted";
        const same = sameFinding(prev, found);
        if (same && prev!.applied === applied) return c;
        specChanged = true;
        if (!same) rep.proposed++;
        if (prev?.applied && !(applied && same)) {
          // It stops being the finding consensus uses: gone, changed, or no longer trusted.
          if (!applied && same) rep.withdrawn++;
          note("unapplied", prev);
        }
        if (applied && !(same && prev!.applied)) {
          rep.applied++;
          note("applied", found);
        }
        return { ...c, autoCorrection: { ...found, applied, at: same ? prev!.at : at } };
      });
      if (!specChanged) return s;
      changed = true;
      return { ...s, claims };
    });
    if (changed) drones.upsert({ ...drone, specs, updatedAt: at });
  }
  return rep;
}
