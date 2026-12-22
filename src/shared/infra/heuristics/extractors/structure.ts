import { alt, cue } from "@/shared/lexicons";
import type { Lexicon } from "@/shared/lexicons";
import {
  CHANGED_BY,
  LENGTH_UNITS,
  MASS_UNITS,
  measureCue,
  type AddSpec,
  type Taken,
} from "./common";

/**
 * Airframe / hull structure common to every system class: weights, payload, warhead and
 * dimensions. Cue→number by default; warhead and dimensions also accept number→cue
 * ("50 kg warhead", "12 m long"), which stops at sentence boundaries (see measureCue).
 */
const WEIGHTS: Array<[keyof Lexicon["cues"], string, string]> = [
  ["weightMtow", "weight_mtow", "Maximum takeoff weight"],
  ["weightEmpty", "weight_empty", "Empty weight"],
  ["weightLaunch", "weight_launch", "Launch weight"],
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

/** What a system carries: "вантаж вагою до 150 кг" is its load, "a 20 kg shell" is not its weight. */
const LOAD_BEFORE =
  /(?:cargo|loads?|bombs?|shells?|munitions?|вантаж\p{L}*|поранен\p{L}*|боєприпас\p{L}*|бомб\p{L}*|снаряд\p{L}*|груз\p{L}*|ранен\p{L}*|боеприпас\p{L}*|ракет\p{L}*)\s+(?:with (?:a |an )?)?$/iu;
const CARRIES = new RegExp(String.raw`(?<!\p{L})${alt((l) => l.verbs.carry)}(?!\p{L})`, "iu");

/** "The warhead's weight", "the engine weighs": a weight named after its part. */
const OF_THE_PART =
  /(?:warhead|payload|explosive|cargo|load|charge|engine|motor|battery|(?:боев|бойов)\p{L}*(?:\s+част\p{L}*)?|груза|вантажу|заряд[ау]?|двигатель|двигун|батарея|аккумулятор|акумулятор)['’]?s?\s+$/iu;

export function extractStructure(raw: string, add: AddSpec, taken: Taken) {
  for (const [cueKey, key, label] of WEIGHTS)
    measureCue(raw, add, {
      cue: cue(cueKey),
      units: MASS_UNITS,
      key,
      label,
      gap: 20,
      notWithin: CHANGED_BY,
      notBetween: PART_WEIGHT,
      notBefore: OF_THE_PART,
      taken,
    });

  // "має запас пального 15 л" / "fuel capacity of 15 L" - tank volume, not a mass.
  measureCue(raw, add, {
    cue: cue("fuelCapacity"),
    units: ["l"],
    key: "fuel_capacity",
    label: "Fuel capacity",
  });

  for (const order of ["before", "after"] as const)
    measureCue(raw, add, {
      cue: cue("warhead"),
      units: MASS_UNITS,
      key: "warhead",
      label: "Warhead weight",
      gap: 20,
      notWithin: CHANGED_BY,
      notBefore: WEIGHED_WITH,
      order,
      taken,
    });
  // After the warhead: "carries a 450 kg warhead" states no other load.
  measureCue(raw, add, {
    cue: cue("payload"),
    units: MASS_UNITS,
    key: "payload",
    label: "Payload capacity",
    gap: 20,
    notWithin: CHANGED_BY,
    notBefore: WEIGHED_WITH,
    taken,
    yields: true,
  });
  measureCue(raw, add, {
    cue: cue("payloadAfter"),
    units: MASS_UNITS,
    key: "payload",
    label: "Payload capacity",
    gap: 12,
    notBefore: WEIGHED_WITH,
    order: "after",
    taken,
  });
  // Last of the masses: a weight that says which it is, or whose, has been taken above.
  measureCue(raw, add, {
    cue: cue("weightTotal"),
    units: MASS_UNITS,
    key: "weight",
    label: "Weight",
    gap: 20,
    notWithin: CHANGED_BY,
    notBetween: PART_WEIGHT,
    notBefore: OF_THE_PART,
    file: (_, sentence) =>
      !LOAD_BEFORE.test(sentence)
        ? ["weight", "Weight"]
        : CARRIES.test(sentence)
          ? ["payload", "Payload capacity"]
          : undefined,
    taken,
    yields: true,
  });

  // Not millimetres before a cue: "120 mm high-explosive" and "122 mm long-range" are calibres.
  const after = LENGTH_UNITS.filter((u) => u !== "mm");
  for (const [cueKey, key, label] of DIMENSIONS)
    for (const order of ["before", "after"] as const)
      measureCue(raw, add, {
        cue: cue(cueKey),
        units: order === "before" ? LENGTH_UNITS : after,
        key,
        label,
        gap: 16,
        order,
        notWithin: ADJECTIVE,
        notBetween: key === "height" ? NOT_HEIGHT : NOT_LENGTH,
        notBefore: key === "height" ? CLIMBS_TO : PART_BEFORE,
        taken,
        yields: true,
      });
}
