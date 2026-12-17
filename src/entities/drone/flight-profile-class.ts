import { carriedHistory, reapplyCheck, withdrawal } from "./reapply";
import type { MissileUse } from "./scope-class";
import { recheckDroneBounds } from "./verification-drone";
import type { Drone, FlightProfileAuto } from "./types";

/**
 * Whether an entry flies a ballistic profile, decided without an analyst. Pure: the reports are
 * read by the caller (shared/infra/identity/flight-profile-promotion.server.ts), which passes what
 * they say (`missileUse` in scope-class.ts).
 *
 * The profile swaps the plausible bounds of speed, altitude, range and weight for a ballistic
 * missile's (auto-correction.ts): the ceilings are far higher and the floors are too, so a subsonic
 * figure on such an entry is rejected. It is therefore set only on what the reports themselves call
 * a ballistic missile: the entry's scope is `other`, at least two independent sources bind a
 * ballistic descriptor to its name ("Iskander-M ballistic missile"), and none binds another kind of
 * missile ("cruise missile") or an unmanned descriptor to it. A name followed by a hyphen and a
 * letter is another name ("Iskander-K cruise missile" says nothing about "Iskander"), and a family
 * or an entry that has variants gets no profile: its figures are several systems'. A source on
 * probation cannot be one of the two, and can still be the one that blocks. When that does not
 * hold nothing is set. An analyst's word (`flightProfileReview`) is final.
 *
 * A profile files nothing: setting it and taking it back both redo the bounds check of the entry's
 * claims, which is the whole effect and the whole reversal.
 */

export const PROFILE_MIN_SOURCES = 2;
export const FLIGHT_PROFILE_CATEGORY = "flight_profile:auto";

/** A flight profile the system set that is still in force. */
export const flightProfileAutoInForce = (d: Drone): boolean =>
  !!d.flightProfile &&
  !!d.flightProfileAuto &&
  !d.flightProfileAuto.revokedAt &&
  !d.flightProfileReview;

export interface FlightProfileGate {
  pass: boolean;
  reasons: string[];
  blocks: string[];
}

const countsLine = (u: MissileUse) =>
  `${u.ballistic} ballistic, ${u.otherMissile} another kind of missile, ${u.unmanned} unmanned`;

/**
 * The decision for one entry, without the reports when `use` is undefined (then it says only
 * whether the entry may be looked at). `drone` is the entry as readers see it; a recheck passes it
 * without the profile in force, to ask what the reports say now.
 */
export function flightProfileGate(
  drone: Drone,
  use: MissileUse | undefined,
  now: number = Date.now(),
  /** Whether other entries are recorded as its variants (`familyIndex` in relations.ts). */
  hasVariants = false,
): FlightProfileGate {
  const blocks: string[] = [];
  const reasons: string[] = [];
  if (drone.mergedInto) blocks.push("merged into another entry");
  if (drone.systemClass === "family") blocks.push("a family entry covers several systems");
  else if (hasVariants || drone.variantIds?.length)
    blocks.push("it has variants, which may fly differently");
  if (drone.flightProfileReview) blocks.push("an analyst has set the flight profile");
  if (drone.flightProfile && !flightProfileAutoInForce(drone))
    blocks.push(`the flight profile is already ${drone.flightProfile}`);
  if (drone.scope !== "other") blocks.push("its scope is not settled as other");
  if (use) {
    if (use.ballistic < PROFILE_MIN_SOURCES)
      blocks.push(
        `${use.ballistic}/${PROFILE_MIN_SOURCES} independent sources call it a ballistic missile`,
      );
    if (use.otherMissile > 0)
      blocks.push(`${use.otherMissile} source(s) call it another kind of missile`);
    if (use.unmanned > 0) blocks.push(`${use.unmanned} source(s) call it unmanned`);
    if (!blocks.length) {
      reasons.push(`Ballistic: ${countsLine(use)} independent sources`);
      const past = drone.flightProfileAuto;
      if (past?.revokedAt) {
        const again = reapplyCheck(past, {
          evidence: use.ballistic,
          stoodOn: past.sources,
          at: now,
        });
        if (!again.ok) blocks.push(`an earlier ballistic profile was ${again.reason}`);
      }
    }
  }
  return { pass: !!use && blocks.length === 0, reasons, blocks };
}

/**
 * The entry with the ballistic profile set by the system, what it rested on, and its bounds
 * checked again under it.
 */
export function withFlightProfile(drone: Drone, use: MissileUse, at: string): Drone {
  const auto: FlightProfileAuto = {
    at,
    profile: "ballistic",
    sources: use.ballistic,
    quotes: use.quotes.slice(0, 5),
    checkedAt: at,
    ...carriedHistory(drone.flightProfileAuto, use.ballistic),
  };
  const { flightProfileCheckedAt: _looked, ...rest } = drone;
  void _looked;
  return recheckDroneBounds({ ...rest, flightProfile: "ballistic", flightProfileAuto: auto }, at);
}

/**
 * Take back a profile the system set: the profile goes, the marker stays with `revokedAt`, and the
 * bounds are checked again without it. Undefined when there is nothing of the system's to take back.
 */
export function withdrawFlightProfile(
  drone: Drone,
  reason: string,
  at: string,
  evidenceNow?: number,
): Drone | undefined {
  if (!flightProfileAutoInForce(drone)) return undefined;
  const auto = drone.flightProfileAuto!;
  const { flightProfile: _profile, ...rest } = drone;
  void _profile;
  return recheckDroneBounds(
    {
      ...rest,
      flightProfileAuto: {
        ...auto,
        ...withdrawal(auto, auto.sources, at, evidenceNow),
        revokedReason: reason.slice(0, 300),
      },
    },
    at,
  );
}
