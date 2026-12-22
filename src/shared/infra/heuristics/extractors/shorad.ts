import { cue } from "@/shared/lexicons";
import {
  END,
  HEIGHT_UNITS,
  NUMBER,
  REACH_UNITS,
  SPEED_UNITS,
  type AddSpec,
  type Taken,
  measureCue,
  num,
} from "./common";

/** "4 target channels" / "up to 4 simultaneous targets" - number before or after the cue. */
const CHANNELS = [
  new RegExp(`(${NUMBER})\\s*${cue("targetChannels")}`, "giu"),
  new RegExp(`${cue("targetChannels")}[^\\d\\n]{0,12}(${NUMBER})${END}`, "giu"),
];

/** Mobile air defence and radars: engagement envelope, detection range, target channels. */
export function extractShorad(raw: string, add: AddSpec, taken: Taken) {
  for (const order of ["before", "after"] as const) {
    const gap = order === "before" ? 24 : 8;
    measureCue(raw, add, {
      cue: cue("engagementRange"),
      units: REACH_UNITS,
      key: "engagement_range",
      label: "Engagement range",
      gap,
      order,
      taken,
    });
    measureCue(raw, add, {
      cue: cue("detectionRange"),
      units: REACH_UNITS,
      key: "detection_range",
      label: "Detection range",
      gap,
      order,
      taken,
    });
  }
  measureCue(raw, add, {
    cue: cue("targetAltitude"),
    units: HEIGHT_UNITS,
    key: "target_altitude_max",
    label: "Maximum target altitude",
    taken,
  });
  measureCue(raw, add, {
    cue: cue("targetSpeed"),
    units: SPEED_UNITS,
    key: "target_speed_max",
    label: "Target speed",
    taken,
  });
  for (const re of CHANNELS) {
    for (const m of raw.matchAll(re)) {
      const v = num(m[1]!);
      if (Number.isInteger(v) && v > 0 && v < 1000)
        add("target_channels", "Target channels", v, undefined, m[0]);
    }
  }
}
