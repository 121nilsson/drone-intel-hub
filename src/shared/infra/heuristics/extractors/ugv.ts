import { cue } from "@/shared/lexicons";
import { MASS_UNITS, TIME_UNITS, type AddSpec, type Taken, measureCue } from "./common";

/** Ground robots: load/towing capacity and battery operating time. */
export function extractUgv(raw: string, add: AddSpec, taken: Taken) {
  measureCue(raw, add, {
    cue: cue("ugvLoad"),
    units: MASS_UNITS,
    key: "payload",
    label: "Payload capacity",
    gap: 20,
    taken,
  });
  measureCue(raw, add, {
    cue: cue("ugvOperatingTime"),
    units: TIME_UNITS,
    key: "endurance",
    label: "Endurance",
    taken,
  });
}
