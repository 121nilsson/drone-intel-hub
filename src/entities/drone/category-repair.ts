import { propulsionIdFor, type TaxonomyTerm } from "@/entities/normalization/taxonomy";
import { isEngineMisread } from "./named-part";
import { readingsOf } from "./observation-sources";
import { isWeaponCount } from "./payload-kind";
import { sensorCategoryFor } from "./sensor-kind";
import type { Drone, PayloadObservation, SensorObservation, SupplyComponent } from "./types";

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
  components?: SupplyComponent[];
  changes: Array<{ kind: "propulsion" | "sensors" | "payloads" | "components"; detail: string }>;
}

/** Whether a stored payload is a count of weapons in every post that states it. */
export const isCountedPayload = (p: PayloadObservation): boolean =>
  !p.kept && readingsOf(p).every(isWeaponCount);

/** Whether a stored part is what the engine rule took for an engine, in every post that states it. */
export const isMisreadPart = (c: SupplyComponent, systemKeys: ReadonlySet<string>): boolean =>
  !c.kept && readingsOf(c).every((r) => isEngineMisread(r, systemKeys));

/**
 * `terms` is the stored taxonomy, so an alias mapped on the Taxonomy page fills a missing id.
 * `systemKeys` are the catalogue's names (named-part.ts); without them no part is judged.
 */
export function repairCategories(
  drone: Drone,
  terms?: readonly TaxonomyTerm[],
  systemKeys?: ReadonlySet<string>,
): CategoryRepair {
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
  const kept = payloads.filter((p) => !isCountedPayload(p));
  if (kept.length !== payloads.length) {
    out.payloads = kept;
    for (const p of payloads)
      if (!kept.includes(p))
        changes.push({
          kind: "payloads",
          detail: `dropped "${p.name} × ${p.quantity}": a count of weapons, not a payload (“${p.evidence}”)`,
        });
  }

  // The aircraft, its class or its builder, stored as an engine by the rule (named-part.ts).
  if (systemKeys) {
    const parts = drone.components.filter((c) => !isMisreadPart(c, systemKeys));
    if (parts.length !== drone.components.length) {
      out.components = parts;
      for (const c of drone.components)
        if (!parts.includes(c))
          changes.push({
            kind: "components",
            detail: `dropped engine "${c.model}": the words name the aircraft, not its engine (“${c.evidence}”)`,
          });
    }
  }
  return out;
}
