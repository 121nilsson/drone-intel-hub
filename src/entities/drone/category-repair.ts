import { propulsionIdFor, type TaxonomyTerm } from "@/entities/normalization/taxonomy";
import { isWeaponCount } from "./payload-kind";
import { sensorCategoryFor } from "./sensor-kind";
import type { Drone, PayloadObservation, SensorObservation } from "./types";

/**
 * The categorical values of one entry brought to one form (called by repairDrone). Nothing the
 * reports wrote is rewritten: the raw propulsion string stays as it was, an observation keeps its
 * name and its quote. What changes is only a value derived from them that was missing or wrong.
 *
 * Nothing records who set a stored `propulsionId`, so one that is set is never changed: only a
 * missing one is filled, which is a no-op on the next run.
 */

export interface CategoryRepair {
  propulsionId?: string;
  sensors?: SensorObservation[];
  payloads?: PayloadObservation[];
  changes: Array<{ kind: "propulsion" | "sensors" | "payloads"; detail: string }>;
}

/** `terms` is the stored taxonomy, so an alias mapped on the Taxonomy page fills a missing id. */
export function repairCategories(drone: Drone, terms?: readonly TaxonomyTerm[]): CategoryRepair {
  const changes: CategoryRepair["changes"] = [];
  const out: CategoryRepair = { changes };

  if (!drone.propulsionId) {
    const id = propulsionIdFor(drone.propulsion, terms);
    if (id) {
      out.propulsionId = id;
      changes.push({
        kind: "propulsion",
        detail: `propulsion "${drone.propulsion}" → ${id} (the written string is kept)`,
      });
    }
  }

  // A sensor stored as "other" (the extractor's fall-back) or with no category is filed under
  // what its own name says, when the stored union has a value for it.
  let filed = 0;
  const sensors = (drone.sensors ?? []).map((s) => {
    if (s.category && s.category !== "other") return s;
    const category = sensorCategoryFor(s);
    if (!category) return s;
    filed++;
    return { ...s, category };
  });
  if (filed) {
    out.sensors = sensors;
    changes.push({
      kind: "sensors",
      detail: `${filed} sensor(s) filed under the category their name gives`,
    });
  }

  // A count of weapons used or held in stock, filed as a payload by a post that only names the system.
  const payloads = drone.payloads ?? [];
  const kept = payloads.filter((p) => !isWeaponCount(p));
  if (kept.length !== payloads.length) {
    out.payloads = kept;
    for (const p of payloads)
      if (!kept.includes(p))
        changes.push({
          kind: "payloads",
          detail: `dropped "${p.name} × ${p.quantity}": a count of weapons, not a payload (“${p.evidence}”)`,
        });
  }
  return out;
}
