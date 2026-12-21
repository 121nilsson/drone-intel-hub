import { cue, unit } from "@/shared/lexicons";
import type { Lexicon } from "@/shared/lexicons";
import { CHANGED_BY, lengthUnits, massUnits, measureCue, type AddSpec } from "./common";

/**
 * Airframe / hull structure common to every system class: weights, payload, warhead and
 * dimensions. Cue→number by default; warhead and dimensions also accept number→cue
 * ("50 kg warhead", "12 m long"), which stops at sentence boundaries (see measureCue).
 */
const WEIGHTS: Array<[keyof Lexicon["cues"], string, string]> = [
  ["weightMtow", "weight_mtow", "Maximum takeoff weight"],
  ["weightEmpty", "weight_empty", "Empty weight"],
  ["weightLaunch", "weight_launch", "Launch weight"],
  ["payload", "payload", "Payload capacity"],
];

const DIMENSIONS: Array<[keyof Lexicon["cues"], string, string]> = [
  ["length", "length", "Length"],
  ["height", "height", "Height"],
  ["width", "width", "Width"],
  ["diameter", "diameter", "Diameter"],
];

/** "Вес боевой части 105 кг" is the warhead's weight, not the launch weight. */
const PART_WEIGHT =
  /^\s*(?:of\s+(?:the\s+|its\s+)?)?(?:warhead|payload|боев|бойов|полезн|корисн|нагрузк|навантаж|заряд|бч|б\/ч)/iu;

/** "Стартовая масса с боевой частью 200 кг" is the whole weight, not the warhead's. */
const WEIGHED_WITH =
  /(?<!\p{L})(?:масс?\p{L}*|вес|вага|mtow|mass|weight|startvikt|tomvikt)\s*\(?(?:с|со|з|із|зі|без|with|without|including|incl\.?|excluding|excl\.?|no|med|utan)\s+(?:\p{L}+\s+)?$/iu;

/** In "2 м в длину и 1 м в ширину" the 1 m after "and" is the next dimension. */
const THEN = /^\s*(?:и|та|і|й)\s+$/iu;

/** "Высота полета 300 м" is how high it flies, not how tall it is. */
const OF_FLIGHT = /(?<!\p{L})(?:пол[её]т(?:а|у)?|польоту|flight)(?!\p{L})/iu;

const NOT_HEIGHT = new RegExp(`${THEN.source}|${OF_FLIGHT.source}`, "iu");

/** So is a height it climbs to or flies at: "набрав висоту 1000 м", "flying at a height of 300 m". */
const CLIMBS_TO =
  /(?<!\p{L})(?:(?:набр|набир|набор|набір|подня|підня|лет(?:ит|ят|ать|ел)|літа(?:є|ти|ють)|летить)\p{L}*\s+(?:на\s+)?|fl(?:y|ies|ying|ew)\s+(?:at|to)\s+(?:an?\s+|the\s+)?)(?:\p{L}+\s+)?$/iu;

/** A part's length or diameter, or a hole's, is not the system's: "barrel length", "длина волны". */
const OF_PART =
  /^\s*(?:волны|хвилі|ствол|линз|лінз|объектив|об['’]єктив|оптоволокн|волокн|кабел|катушк|котушк|пропелл?ер|винт|гвинт|ротор|отверст|отвор)/iu;
const PART_BEFORE =
  /(?:wave|(?<!\p{L})(?:focal|barrel|gun|cable|fib(?:er|re)|lens|propell?er|rotor|hole|aperture|отверсти\p{L}*|отв[оі]р\p{L}*|воронк\p{L}*|вирв\p{L}*|шарик\p{L}*|куль(?:ок|к\p{L}*))\s*)$/iu;
const NOT_LENGTH = new RegExp(`${THEN.source}|${OF_PART.source}`, "iu");

/**
 * English puts these after their figure: in "3.5 m long and 0.8 m wide" the 0.8 m is not the
 * length, and in "a long-calibre 155 mm gun" nothing is. "Long: 5 m" and "as long as 5 m" are.
 */
const ADJECTIVE = /^(?:long|wide|tall|high)(?!\s*:|\s+as(?!\p{L}))/iu;

export function extractStructure(raw: string, add: AddSpec) {
  // Pounds stay pounds: normalization converts them; read as "kg" they kept the number only.
  const kg = massUnits();
  for (const [cueKey, key, label] of WEIGHTS)
    measureCue(raw, add, {
      cue: cue(cueKey),
      units: kg,
      key,
      label,
      gap: 20,
      notWithin: CHANGED_BY,
      ...(key === "payload" ? { notBefore: WEIGHED_WITH } : { notBetween: PART_WEIGHT }),
    });

  // "має запас пального 15 л" / "fuel capacity of 15 L" - tank volume, not a mass.
  const liters: Array<[string, string]> = [[unit("liters"), "l"]];
  measureCue(raw, add, {
    cue: cue("fuelCapacity"),
    units: liters,
    key: "fuel_capacity",
    label: "Fuel capacity",
  });

  for (const order of ["before", "after"] as const)
    measureCue(raw, add, {
      cue: cue("warhead"),
      units: kg,
      key: "warhead",
      label: "Warhead weight",
      gap: 20,
      notWithin: CHANGED_BY,
      notBefore: WEIGHED_WITH,
      order,
    });

  // Not millimetres before a cue: "120 mm high-explosive" and "122 mm long-range" are calibres.
  const before = lengthUnits();
  const after = before.filter(([, u]) => u !== "mm");
  for (const [cueKey, key, label] of DIMENSIONS)
    for (const order of ["before", "after"] as const)
      measureCue(raw, add, {
        cue: cue(cueKey),
        units: order === "before" ? before : after,
        key,
        label,
        gap: 16,
        order,
        notWithin: ADJECTIVE,
        notBetween: key === "height" ? NOT_HEIGHT : NOT_LENGTH,
        notBefore: key === "height" ? CLIMBS_TO : PART_BEFORE,
      });
}
