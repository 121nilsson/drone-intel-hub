import { cue } from "@/shared/lexicons";
import { REACH_UNITS, type AddSpec, type Taken, measureCue } from "./common";

/** Jammers, domes and handheld guns: output power and suppression radius. */
export function extractCuas(raw: string, add: AddSpec, taken: Taken) {
  measureCue(raw, add, {
    cue: cue("jammingPower"),
    units: ["kW", "W"],
    key: "jamming_power",
    label: "Jamming power",
    taken,
  });
  measureCue(raw, add, {
    cue: cue("suppressionRadius"),
    units: REACH_UNITS,
    key: "suppression_radius",
    label: "Suppression radius",
    taken,
  });
}
