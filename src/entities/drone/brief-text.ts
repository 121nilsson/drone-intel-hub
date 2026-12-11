import type { Drone } from "./types";

/**
 * What a JavaScript `String(object)` writes. A model that returned an object where the brief asked
 * for text once had this stored as the overview; no brief may carry it.
 */
export const NOT_TEXT = "[object Object]";

/** True when the stored brief or its summary carries `[object Object]` in any field. */
export function hasPoisonedBrief(drone: Pick<Drone, "llmBrief" | "llmSummary">): boolean {
  if (drone.llmSummary?.includes(NOT_TEXT)) return true;
  const b = drone.llmBrief;
  if (!b) return false;
  return [b.overview, ...b.verified, ...b.caveats, ...b.provenance, ...b.nextChecks].some(
    (t) => typeof t === "string" && t.includes(NOT_TEXT),
  );
}

/** The fields a brief leaves on an entry, in one list so dropping a brief drops all of them. */
export function withoutBrief(drone: Drone): Drone {
  const {
    llmBrief: _brief,
    llmSummary: _summary,
    llmSummaryFingerprint: _fingerprint,
    llmSummaryGeneratedAt: _at,
    ...rest
  } = drone;
  return rest as Drone;
}

/** The timeline lines the intake writes about its own handling of an entry: not a report. */
const INTAKE_BOOKKEEPING = /^(Promoted from intake queue|Merged intake)/;

/**
 * Whether the entry has anything a brief could say: a claim, an organisation, a component, an
 * activity record, or a timeline event that is a report and not the intake's own note. Its name,
 * origin and the post that created it are the header of the dossier, not content; a brief about
 * those alone restates one article and costs tokens. The page then shows the plain summary.
 */
export function hasBriefableEvidence(drone: Drone): boolean {
  return (
    drone.specs.some((s) => s.claims.length > 0) ||
    (drone.organizationLinks?.length ?? 0) > 0 ||
    drone.components.length > 0 ||
    (drone.activity?.length ?? 0) > 0 ||
    drone.evolution.some((e) => e.kind !== "other" || !INTAKE_BOOKKEEPING.test(e.description))
  );
}
