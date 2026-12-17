import type { QuantityRange } from "./numeric";

/**
 * Attributes that are themselves a maximum. A source that writes "range up to 250 km" or "до 150
 * км/год" for one of them states the figure, not a bound on it: the maximum range is 250 km. Read
 * as a bound, the same sentence gave `≤250` when a model returned the wording and `250` when a
 * model or the heuristic returned the number, and only the number ever counted in consensus.
 *
 * Listed one by one, not by prefix: "up to 5 kg" of warhead, "up to 150 km/h" of cruise speed or
 * "up to 3 m" of length is a bound on a quantity that is not a maximum, and stays one. "Less than"
 * and "no more than X" of a capacity are not the capacity either; only "up to" is read so.
 */
const STATED_MAXIMA: ReadonlySet<string> = new Set([
  "range.max",
  "range.operational",
  "range.combat",
  "range.combat_radius",
  "range.ferry",
  "range.detection",
  "range.engagement",
  "range.link",
  "range.remote_control",
  "range.fiber_spool",
  "speed.max",
  "speed.target_max",
  "altitude.max",
  "altitude.service_ceiling",
  "altitude.target_max",
  "payload.capacity",
  "weight.mtow",
  "endurance",
  "endurance.flight",
]);

/** Whether "up to X" of this attribute states X. */
export function upToIsTheFigure(semantic: string | undefined): boolean {
  return !!semantic && STATED_MAXIMA.has(semantic);
}

/**
 * The point a reading states for its attribute, in the reading's canonical unit: its own point, or
 * the "up to" figure of an attribute that is a maximum. Undefined for any other bound or range.
 */
export function statedPoint(
  q: { canonicalValue?: number; range?: QuantityRange },
  semantic: string | undefined,
): number | undefined {
  if (q.canonicalValue !== undefined) return q.canonicalValue;
  const r = q.range;
  if (r?.qualifier === "up_to" && r.min === undefined && r.max !== undefined)
    return upToIsTheFigure(semantic) ? r.max : undefined;
  return undefined;
}
