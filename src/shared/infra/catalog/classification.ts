import type { Drone, DroneScope, FlightProfile, SystemClass } from "@/entities/drone/types";
import { withDistinct } from "@/entities/drone/system-hierarchy";
import { recheckDroneBounds } from "@/entities/drone/verification";
import type { CatalogDeps } from "./shared";

/** See CatalogMutations.markDistinct. */
export function markDistinct(
  aId: string,
  bId: string,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const a = d.drones.get(aId);
  const b = d.drones.get(bId);
  if (!a || !b || a.id === b.id) return undefined;
  for (const [x, other] of [
    [b, aId],
    [a, bId],
  ] as const) {
    const apply = (fresh: Drone) => withDistinct(fresh, other, at);
    const next = apply(x);
    if (next !== x) d.drones.upsert(next, apply);
  }
  return d.drones.get(aId);
}

/** See CatalogMutations.setSystemClass. */
export function setSystemClass(
  droneId: string,
  systemClass: SystemClass | null,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = d.drones.get(droneId);
  if (!drone) return undefined;
  const apply = (fresh: Drone): Drone => {
    const { systemClass: _old, ...rest } = fresh;
    void _old;
    // The analyst owns the class from now on: the family loop never touches an entry with a
    // review, and its marker stays only as the record of what it had decided.
    return {
      ...rest,
      ...(systemClass ? { systemClass } : {}),
      classReview: { systemClass, at, by: "analyst" },
      updatedAt: at,
    };
  };
  const next = apply(drone);
  d.drones.upsert(next, apply);
  return next;
}

/** See CatalogMutations.setScope. */
export function setScope(
  droneId: string,
  scope: DroneScope | null,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = d.drones.get(droneId);
  if (!drone) return undefined;
  const apply = (fresh: Drone): Drone => {
    const { scope: _old, ...rest } = fresh;
    void _old;
    // The analyst owns the scope from now on: the scope loop never touches an entry with a
    // review, and its marker stays only as the record of what it had decided.
    return {
      ...rest,
      ...(scope ? { scope } : {}),
      scopeReview: { scope, at, by: "analyst" },
      updatedAt: at,
    };
  };
  const next = apply(drone);
  d.drones.upsert(next, apply);
  return next;
}

/** See CatalogMutations.setFlightProfile. */
export function setFlightProfile(
  droneId: string,
  profile: FlightProfile | null,
  d: Pick<CatalogDeps, "drones">,
  at = new Date().toISOString(),
): Drone | undefined {
  const drone = d.drones.get(droneId);
  if (!drone) return undefined;
  const apply = (fresh: Drone): Drone => {
    const { flightProfile: _old, ...rest } = fresh;
    void _old;
    // The analyst owns the profile from now on: the flight-profile loop never touches an entry
    // with a review, and its marker stays only as the record of what it had decided.
    // What is plausible just changed: redo the bounds check now, not at the next verifier version.
    return recheckDroneBounds(
      {
        ...rest,
        ...(profile ? { flightProfile: profile } : {}),
        flightProfileReview: { profile, at, by: "analyst" },
        updatedAt: at,
      },
      at,
    );
  };
  const next = apply(drone);
  d.drones.upsert(next, apply);
  return next;
}
