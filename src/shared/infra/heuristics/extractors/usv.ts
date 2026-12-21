import { cue, unit } from "@/shared/lexicons";
import { NOT_PLAIN_SPEED, type AddSpec, lengthUnits, measureCue } from "./common";

/**
 * Surface vessels: a plain speed in knots and hull draft, the sea figures the airframe extractors
 * do not read. A stated top or cruise speed in knots, and a range in nautical miles, are read by
 * the UAV matchers, whose units include them; reading them here again only made duplicates the
 * sink dropped. Endurance rides the shared uav/ugv matchers.
 */
export function extractUsv(raw: string, add: AddSpec) {
  measureCue(raw, add, {
    cue: cue("speed"),
    units: [[unit("knots"), "kn"]],
    key: "speed",
    label: "Speed",
    gap: 16,
    notAfter: NOT_PLAIN_SPEED,
  });
  measureCue(raw, add, {
    cue: cue("usvDraft"),
    units: lengthUnits(),
    key: "draft",
    label: "Draft",
  });
}
