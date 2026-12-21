import { cue, unit } from "@/shared/lexicons";
import {
  ENGAGES,
  NEAR_TARGET,
  ENVELOPE,
  NOT_PLAIN_SPEED,
  TARGET_SPEED,
  type AddSpec,
  lengthUnits,
  measureCue,
} from "./common";

/**
 * Which words in the sentence make an altitude the target's. None when the cue says it is the
 * system's flight; for a ceiling a strike ("поражает цели, потолок 3500 м"), and for a bare height
 * also the mention of a target ("цілі висотою до 35 км").
 */
const altitudeGuard = (said: string) =>
  /пол[её]та|польоту|(?:operating|operational|flight|cruising) /iu.test(said)
    ? undefined
    : /высот|висот|потолком|стелею|altitude/iu.test(said)
      ? NEAR_TARGET
      : ENGAGES;

/** Airframe performance: speed, range, endurance, ceiling, wingspan - every registered language. */
export function extractUav(raw: string, add: AddSpec) {
  // A stated top speed, in whatever unit the report used; normalization converts it.
  measureCue(raw, add, {
    cue: cue("maxSpeed"),
    units: [
      [unit("kmh"), "km/h"],
      [unit("knots"), "kn"],
      [unit("mph"), "mph"],
      [unit("mach"), "Mach"],
    ],
    key: "max_speed",
    label: "Maximum speed",
    gap: 16,
    notAfter: TARGET_SPEED,
  });
  measureCue(raw, add, {
    cue: cue("cruiseSpeed"),
    units: [
      [unit("kmh"), "km/h"],
      [unit("knots"), "kn"],
      [unit("mph"), "mph"],
    ],
    key: "cruise_speed",
    label: "Cruise speed",
    gap: 16,
    notAfter: TARGET_SPEED,
  });
  // A speed the report gives without saying top or cruise is read as just that - with or without
  // a cue, since km/h is a speed whatever precedes it ("reached 600 km/h"). Filing every such
  // figure as cruise made the cruise figure wrong far more often than right (21 correct, 99 not,
  // measured over the stored reports).
  measureCue(raw, add, {
    cue: `${cue("speed")}|`,
    units: [[unit("kmh"), "km/h"]],
    key: "speed",
    label: "Speed",
    gap: 16,
    notAfter: NOT_PLAIN_SPEED,
  });
  measureCue(raw, add, {
    cue: cue("range"),
    // Nautical before statute: "nautical miles" must not be read as miles.
    units: [
      [unit("km"), "km"],
      [unit("nmi"), "nmi"],
      [unit("miles"), "mi"],
    ],
    key: "range",
    label: "Range",
    notAfter: ENVELOPE,
    // "Ракеты с дальностью до 1500 км" in a sentence that intercepts them is the target's range.
    notInSentence: (said) => (/ю(?!\p{L})/iu.test(said) ? ENGAGES : undefined),
  });
  measureCue(raw, add, {
    cue: cue("endurance"),
    units: [
      [unit("days"), "d"],
      [unit("hours"), "h"],
      [unit("minutes"), "min"],
    ],
    key: "endurance",
    label: "Endurance",
  });
  measureCue(raw, add, {
    cue: cue("altitude"),
    units: [[unit("km"), "km"]],
    key: "altitude",
    label: "Maximum altitude",
    notAfter: ENVELOPE,
    notInSentence: altitudeGuard,
  });
  // Metres and feet only behind words that can only mean the system's own flight.
  measureCue(raw, add, {
    cue: cue("flightAltitude"),
    units: [
      [unit("m"), "m"],
      [unit("ft"), "ft"],
    ],
    key: "altitude",
    label: "Maximum altitude",
    notAfter: ENVELOPE,
    notInSentence: altitudeGuard,
  });
  measureCue(raw, add, {
    cue: cue("wingspan"),
    units: lengthUnits(),
    key: "wingspan",
    label: "Wingspan",
    gap: 16,
  });
}
