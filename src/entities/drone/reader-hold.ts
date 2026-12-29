import { suspectVoice } from "@/entities/dispatch/injection-scan";
import { readerCouldHold } from "./claim-review";
import { modelFamily } from "./identity-jury";
import type { KnownStanding } from "./known-answers";
import type { Drone, SpecAttribute, SpecClaim } from "./types";

/**
 * The second reader's hold on a verified value: the checks passed it, and an independent reader says
 * the post gives something else and quotes it. The value is then unconfirmed: shown, and counted
 * only while nothing in the attribute is confirmed. It is never taken out, and the verifier's verdict
 * is left as it is, so the claim stays among those the reader is measured on.
 *
 * Whether a reader may hold is decided on known answers (known-answers.ts), never on verified claims
 * taken for right. A new hold takes a family that has earned it and a place under the run's cap. One
 * that stands is released when the reading behind it changes, the family is shown to be over budget,
 * the switch is off, or the owner takes it back. A new reading that contradicts the claim again keeps
 * it, where its family has earned a hold: the marker moves to that reading. Pure.
 */

/** A verified claim its reader contradicted in a way a hold can rest on, whoever the reader is. */
export const contradictsVerified = (c: SpecClaim): boolean =>
  readerCouldHold(c) &&
  c.entailment!.independence === "checked" &&
  !!c.entailment!.claimFingerprint &&
  // A post that talks to a model may be asking for the answer it got.
  !suspectVoice(c);

/** The owner took the hold on this reading back: it is not held again for the same claim. */
export const ownerReleasedHold = (c: SpecClaim): boolean =>
  !!c.readerHold?.releasedAt && c.readerHold.claimFingerprint === c.entailment?.claimFingerprint;

/** Contradicted, not held, and not released by the owner: what the next run may hold. */
export const waitsForHold = (c: SpecClaim): boolean =>
  contradictsVerified(c) && !ownerReleasedHold(c) && !(c.readerHold && !c.readerHold.releasedAt);

export interface HoldChange {
  /** moved: the hold stands on a newer reading. The grade is the same, so it is no decision. */
  action: "applied" | "released" | "moved";
  droneId: string;
  droneName: string;
  specKey: string;
  claimId: string;
  source: string;
  value: string;
  /** The reader's family, and the passage it quoted. */
  family: string;
  span?: string;
  /** Why it was released. */
  why?: string;
}

export interface HoldPlan {
  changes: HoldChange[];
  /** Contradicted values left for a later run by the cap. */
  capped: number;
  /** Contradicted values whose reader has not earned a hold. */
  unearned: number;
}

const familyOf = (c: SpecClaim) => (c.entailment ? modelFamily(c.entailment.model) : "");

/** The reading behind the hold is not the one the claim has now. */
const readAgain = (c: SpecClaim) =>
  c.readerHold!.claimFingerprint !== c.entailment?.claimFingerprint ||
  c.readerHold!.family !== familyOf(c);

function releaseReason(
  c: SpecClaim,
  standing: ReadonlyMap<string, KnownStanding>,
  enabled: boolean,
): string | undefined {
  if (!enabled) return "the switch is off";
  if (!contradictsVerified(c)) return "the reading or the verdict it rested on has changed";
  const status = standing.get(familyOf(c))?.status;
  if (status === "over") return "the reader contradicts too many known answers";
  if (readAgain(c) && status !== "earned")
    return "it was read again by a reader that has not earned a hold";
  return undefined;
}

/** What one run does: every hold whose reason is gone is released, then up to `cap` new ones. */
export function planHolds(
  drones: readonly Drone[],
  standings: readonly KnownStanding[],
  opts: { enabled: boolean; cap: number },
): HoldPlan {
  const standing = new Map(standings.map((s) => [s.family, s]));
  const changes: HoldChange[] = [];
  const due: { change: HoldChange; at: string }[] = [];
  let unearned = 0;
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const c of spec.claims) {
        if (!c.id) continue;
        const change = (action: HoldChange["action"], why?: string): HoldChange => ({
          action,
          droneId: drone.id,
          droneName: drone.name,
          specKey: spec.key,
          claimId: c.id!,
          source: c.source,
          value: c.raw ?? String(c.value),
          family: familyOf(c),
          ...(c.entailment?.span ? { span: c.entailment.span } : {}),
          ...(why ? { why } : {}),
        });
        if (c.readerHold && !c.readerHold.releasedAt) {
          const why = releaseReason(c, standing, opts.enabled);
          if (why) changes.push(change("released", why));
          else if (readAgain(c)) changes.push(change("moved"));
        } else if (opts.enabled && waitsForHold(c)) {
          if (standing.get(familyOf(c))?.status === "earned")
            due.push({ change: change("applied"), at: c.entailment!.at });
          else unearned++;
        }
      }
  // The longest waiting first.
  due.sort((a, b) => a.at.localeCompare(b.at) || a.change.claimId.localeCompare(b.change.claimId));
  const taken = due.slice(0, Math.max(0, opts.cap));
  return {
    changes: [...changes, ...taken.map((d) => d.change)],
    capped: due.length - taken.length,
    unearned,
  };
}

/**
 * The entry with the planned changes on it. Replayed onto a newer copy after a write conflict, so a
 * claim whose reading is no longer the one the plan saw is left alone.
 */
export function applyHolds(
  drone: Drone,
  changes: ReadonlyMap<string, HoldChange>,
  at: string,
): Drone {
  return editClaims(drone, (c) => {
    const change = c.id ? changes.get(c.id) : undefined;
    if (!change) return c;
    if (change.action === "released") {
      if (!c.readerHold || c.readerHold.releasedAt) return c;
      const { readerHold: _gone, ...rest } = c;
      void _gone;
      return rest;
    }
    const marker = { claimFingerprint: c.entailment?.claimFingerprint ?? "", family: familyOf(c) };
    if (change.action === "moved")
      return c.readerHold && !c.readerHold.releasedAt && contradictsVerified(c) && readAgain(c)
        ? { ...c, readerHold: { at: c.readerHold.at, ...marker } }
        : c;
    if (!waitsForHold(c)) return c;
    return { ...c, readerHold: { at, ...marker } };
  });
}

/** The owner's release of one hold, remembered on the claim. The same entry when it is not held. */
export const releaseHold = (drone: Drone, claimId: string, at: string): Drone =>
  editClaims(drone, (c) =>
    c.id === claimId && c.readerHold && !c.readerHold.releasedAt
      ? { ...c, readerHold: { ...c.readerHold, releasedAt: at } }
      : c,
  );

function editClaims(drone: Drone, edit: (c: SpecClaim) => SpecClaim): Drone {
  let changed = false;
  const specs = drone.specs.map((spec): SpecAttribute => {
    const claims = spec.claims.map(edit);
    if (claims.every((c, i) => c === spec.claims[i])) return spec;
    changed = true;
    return { ...spec, claims };
  });
  return changed ? { ...drone, specs } : drone;
}
