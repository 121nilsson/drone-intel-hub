import { cue } from "@/shared/lexicons";
import { LENGTH_UNITS, NOT_PLAIN_SPEED, type AddSpec, type Taken, measureCue } from "./common";

/**
 * Surface vessels: a plain speed in knots and hull draft, the sea figures the airframe extractors
 * do not read. A stated top or cruise speed in knots, and a range in nautical miles, are read by
 * the UAV matchers, whose units include them; reading them here again only made duplicates the
 * sink dropped. Endurance rides the shared uav/ugv matchers.
 */
export function extractUsv(raw: string, add: AddSpec, taken: Taken) {
  measureCue(raw, add, {
    cue: cue("speed"),
    units: ["kn"],
    key: "speed",
    label: "Speed",
    gap: 16,
    notAfter: NOT_PLAIN_SPEED,
    taken,
    yields: true,
  });
  measureCue(raw, add, {
    cue: cue("usvDraft"),
    units: LENGTH_UNITS,
    key: "draft",
    label: "Draft",
    taken,
  });
}
