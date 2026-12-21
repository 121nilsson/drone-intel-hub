import { cue } from "@/shared/lexicons";
import { figuresOf } from "../figures";
import {
  DISTANCE_UNITS,
  ENGAGES,
  ENVELOPE,
  HEIGHT_UNITS,
  LENGTH_UNITS,
  NEAR_TARGET,
  NOT_PLAIN_SPEED,
  SPEED_UNITS,
  TARGET_SPEED,
  TIME_UNITS,
  type AddSpec,
  type Filed,
  type Taken,
  measureCue,
} from "./common";
import { reachOf } from "./frames";

const ALTITUDE = ["altitude", "Maximum altitude"] as const;
const TARGET_ALTITUDE = ["target_altitude_max", "Maximum target altitude"] as const;

/**
 * Whose altitude it is. The system's own when the cue says it is the flight's. For a ceiling a
 * strike in the sentence makes it the target's ("поражает цели, потолок 3500 м"), and for a bare
 * height also the mention of a target, which does not say enough to file it ("цілі висотою").
 */
function altitudeOf(said: string, sentence: string): Filed | undefined {
  if (/пол[её]та|польоту|(?:operating|operational|flight|cruising) /iu.test(said)) return ALTITUDE;
  if (ENGAGES.test(sentence)) return TARGET_ALTITUDE;
  return /высот|висот|потолком|стелею|altitude/iu.test(said) && NEAR_TARGET.test(sentence)
    ? undefined
    : ALTITUDE;
}

/** A speed that is a rule's, the wind's or another thing's: "limited to 90 km/h", "faster than". */
const OTHERS_SPEED =
  /(?:limit|restrict|threshold|faster than|slower than|wind|gust|exceed(?:s|ing)? the|targeting|огранич|обмеж|порог|быстрее|швидше|ветер|ветр|вітер|вітр)[^.!?;\n]*$/iu;

/** Airframe performance: speed, range, endurance, ceiling, wingspan - every registered language. */
export function extractUav(raw: string, add: AddSpec, taken: Taken) {
  // A stated top speed, in whatever unit the report used; normalization converts it.
  measureCue(raw, add, {
    cue: cue("maxSpeed"),
    units: SPEED_UNITS,
    key: "max_speed",
    label: "Maximum speed",
    gap: 16,
    notAfter: TARGET_SPEED,
    taken,
  });
  measureCue(raw, add, {
    cue: cue("cruiseSpeed"),
    units: SPEED_UNITS,
    key: "cruise_speed",
    label: "Cruise speed",
    gap: 16,
    notAfter: TARGET_SPEED,
    taken,
  });
  measureCue(raw, add, {
    cue: cue("speed"),
    units: ["km/h", "mph", "Mach", "m/s"],
    key: "speed",
    label: "Speed",
    gap: 16,
    notAfter: NOT_PLAIN_SPEED,
    notInSentence: () => OTHERS_SPEED,
    notBetween: OTHERS_SPEED,
    taken,
    yields: true,
  });
  // A speed the report gives without saying top or cruise is read as just that, with or without a
  // cue, since km/h is a speed whatever precedes it ("reached 600 km/h"). Filing every such figure
  // as cruise made the cruise figure wrong far more often than right (21 correct, 99 not, measured
  // over the stored reports).
  for (const f of figuresOf(raw)) {
    if (f.unit !== "km/h" || taken.has(f)) continue;
    const before = raw.slice(Math.max(0, f.start - 40), f.start);
    if (NOT_PLAIN_SPEED.test(before.slice(-24)) || OTHERS_SPEED.test(before)) continue;
    add("speed", "Speed", f.value, f.unit, raw.slice(f.start, f.end));
  }
  for (const order of ["before", "after"] as const)
    measureCue(raw, add, {
      cue: cue(order === "before" ? "range" : "rangeAfter"),
      units: DISTANCE_UNITS,
      key: "range",
      label: "Range",
      gap: order === "before" ? 24 : 12,
      notAfter: ENVELOPE,
      // "40 km engagement range" is read as that, after this.
      notWithin: ENVELOPE,
      // "Ракеты с дальностью до 1500 км" in a sentence that intercepts them is the target's range.
      notInSentence: (said) => (/ю(?!\p{L})/iu.test(said) ? ENGAGES : undefined),
      file: reachOf,
      order,
      taken,
    });
  measureCue(raw, add, {
    cue: cue("linkRange"),
    units: ["km", "nmi", "mi", "m"],
    key: "link_range",
    label: "Control link range",
    taken,
  });
  measureCue(raw, add, {
    cue: cue("combatRadius"),
    units: DISTANCE_UNITS,
    key: "combat_radius",
    label: "Combat radius",
    taken,
  });
  for (const order of ["before", "after"] as const)
    measureCue(raw, add, {
      cue: cue(order === "before" ? "endurance" : "enduranceAfter"),
      units: TIME_UNITS,
      key: "endurance",
      label: "Endurance",
      gap: order === "before" ? 24 : 10,
      order,
      taken,
    });
  measureCue(raw, add, {
    cue: cue("altitude"),
    units: ["km"],
    key: "altitude",
    label: "Maximum altitude",
    notAfter: ENVELOPE,
    file: altitudeOf,
    taken,
  });
  // Metres and feet only behind words that can only mean the system's own flight.
  measureCue(raw, add, {
    cue: cue("flightAltitude"),
    units: ["m", "ft"],
    key: "altitude",
    label: "Maximum altitude",
    notAfter: ENVELOPE,
    file: altitudeOf,
    taken,
  });
  // "Engages targets at ranges up to 40 km and altitudes up to 5 km": only beside a strike.
  measureCue(raw, add, {
    cue: cue("altitudeAt"),
    units: HEIGHT_UNITS,
    key: "target_altitude_max",
    label: "Maximum target altitude",
    file: (_, sentence) => (ENGAGES.test(sentence) ? TARGET_ALTITUDE : undefined),
    taken,
    yields: true,
  });
  measureCue(raw, add, {
    cue: cue("wingspan"),
    units: LENGTH_UNITS,
    key: "wingspan",
    label: "Wingspan",
    gap: 16,
    taken,
  });
  measureCue(raw, add, {
    cue: cue("wingspan"),
    units: LENGTH_UNITS,
    key: "wingspan",
    label: "Wingspan",
    gap: 8,
    order: "after",
    taken,
  });
}
