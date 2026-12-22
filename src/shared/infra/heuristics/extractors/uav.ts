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
  sentenceBefore,
} from "./common";
import { reachOf } from "./frames";
import { limitFigures } from "./limits";

const ALTITUDE = ["altitude", "Maximum altitude"] as const;
const TARGET_ALTITUDE = ["target_altitude_max", "Maximum target altitude"] as const;

/**
 * Whose altitude it is. The system's own when the cue says it is the flight's. For a ceiling a
 * strike in the sentence makes it the target's ("поражает цели, потолок 3500 м"), and for a bare
 * height also the mention of a target, which does not say enough to file it ("цілі висотою").
 */
function altitudeOf(said: string, sentence: string): Filed | undefined {
  if (/пол[её]та|польоту|(?:рабоч|робоч)|(?:operating|operational|flight|cruising) /iu.test(said))
    return ALTITUDE;
  if (ENGAGES.test(sentence)) return TARGET_ALTITUDE;
  return /высот|висот|потолком|стелею|altitude/iu.test(said) && NEAR_TARGET.test(sentence)
    ? undefined
    : ALTITUDE;
}

/** The wind's speed or a shell's, by the word right before the cue: "wind speeds of up to". */
const NOT_THE_SYSTEMS =
  /(?<!\p{L})(?:wind|gust|muzzle|initial|вітр\p{L}*|ветр\p{L}*|початков\p{L}*|начальн\p{L}*)\s+$/iu;
/** What is struck flies at it: "intercept drones flying at 600 km/h", "цели, летящие со". */
const STRUCK_FLIES = new RegExp(
  String.raw`(?:${ENGAGES.source})[^.!?;\n]*(?<!\p{L})(?:flying|(?:that|which) fly|(?:які|що) летять|летящ\p{L}*)[^.!?;\n]{0,24}$`,
  "iu",
);
/** The same where the cue itself says it flies: "catch Shahed drones [flying at up to] 200 km/h". */
const STRUCK = new RegExp(`${ENGAGES.source}|(?<!\\p{L})(?:catch|chase|counter)(?!\\p{L})`, "iu");
const struckFlies = (said: string) => (/^flying/iu.test(said) ? STRUCK : STRUCK_FLIES);

/** A speed that is the wind's or another thing's: "faster than". A rule's is in limits.ts. */
const OTHERS_SPEED =
  /(?:снаряд|кул[іь](?!\p{L})|пул[ия](?!\p{L})|faster than|slower than|(?<!\p{L})wind(?!\p{L})|gust|exceed(?:s|ing)? the|targeting|быстрее|швидше|ветер|ветр|вітер|вітр)[^.!?;\n]{0,60}$/iu;

/** Airframe performance: speed, range, endurance, ceiling, wingspan - every registered language. */
export function extractUav(raw: string, add: AddSpec, taken: Taken) {
  // Claimed before any cue, so that none reads them.
  const limits = limitFigures(raw);
  for (const f of limits) taken.add(f);
  // Cruise first: "speed up to", a top speed's cue, also stands in "cruising speed up to 400 km/h".
  measureCue(raw, add, {
    cue: cue("cruiseSpeed"),
    units: SPEED_UNITS,
    key: "cruise_speed",
    label: "Cruise speed",
    gap: 16,
    notAfter: TARGET_SPEED,
    notBetween: new RegExp(cue("maxSpeed"), "iu"),
    taken,
    yields: true,
  });
  // A stated top speed, in whatever unit the report used; normalization converts it.
  measureCue(raw, add, {
    cue: cue("maxSpeed"),
    units: SPEED_UNITS,
    key: "max_speed",
    label: "Maximum speed",
    gap: 16,
    notAfter: TARGET_SPEED,
    notBefore: NOT_THE_SYSTEMS,
    notInSentence: struckFlies,
    taken,
    yields: true,
  });
  for (const [after, key, label] of [
    ["maxSpeedAfter", "max_speed", "Maximum speed"],
    ["cruiseSpeedAfter", "cruise_speed", "Cruise speed"],
  ] as const)
    measureCue(raw, add, {
      cue: cue(after),
      units: SPEED_UNITS,
      key,
      label,
      gap: 12,
      notAfter: TARGET_SPEED,
      order: "after",
      taken,
    });
  // A post that calls 161 km/h a limit means it by a bare "161 km/h" as well: "Terminals capped".
  for (const f of figuresOf(raw))
    if (limits.some((l) => l.value === f.value && l.unit === f.unit)) taken.add(f);
  measureCue(raw, add, {
    cue: cue("speed"),
    units: ["km/h", "mph", "Mach", "m/s"],
    key: "speed",
    label: "Speed",
    gap: 16,
    notAfter: NOT_PLAIN_SPEED,
    notBefore: new RegExp(`${NOT_THE_SYSTEMS.source}|${STRUCK_FLIES.source}`, "iu"),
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
    if (STRUCK_FLIES.test(sentenceBefore(raw, f.start))) continue;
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
