import { catalogNames } from "./catalog-names";
import { mentionsName } from "./name-key";
import { figureDigits } from "./target-check";
import type { Drone } from "./types";

/**
 * Whether a sentence that names the system gives the figure to something the system carries: "The
 * Kestrel K7 carries the MAM-L missile with a range of 8 km" is the missile's range. The sentence
 * names the system, so the identity check took such a figure as the system's own.
 *
 * It speaks only when these stand in order before the figure: the system's name, a carrying verb,
 * the thing carried, and words that tie the figure to that thing ("with a range of", "which weighs").
 * The verb and the tie are both needed. "Armed with missiles, it has a range of 300 km" and "carries
 * a missile over 300 km" are about the system, and "Iron Fist sensors detect at 2 km" carries nothing.
 * Pure; it holds a figure as uncertain and never fails one.
 */

const start = String.raw`(?<![\p{L}\p{N}])`;
const end = String.raw`(?![\p{L}\p{N}])`;

/**
 * "fire" and "launch" only as verbs: "Fire Point" is a maker and "the launch of" an event. The
 * Slavic words for "use" only in the active: "застосовується як дрон" is what the system is used as.
 */
const active = (stems: string) => `(?!\\p{L}+с[яь]${end})(?:${stems})\\p{L}*`;
const CARRIES = [
  String.raw`carr(?:y|ies|ied|ying)|(?:can|could|to|will|may|and) (?:fire(?! point)|launch|drop|use)|fir(?:es|ed|ing)|launch(?:es|ing)(?! of)|drops|dropping|uses|using`,
  String.raw`armed with|(?:re-?)?equipped with|(?:out)?fitted with|integrates?`,
  String.raw`нес(?:е|уть|ти)|несуч\p{L}*|озбро[єю]\p{L}*|оснащ\p{L}*|обладна\p{L}*|запуска[єю]\p{L}*`,
  active("використову|застосову|использу|применя"),
  String.raw`нес[её]т|несут|нести|несущ\p{L}*|вооруж\p{L}*|оборудова\p{L}*|запуска[ею]\p{L}*`,
].join("|");
const POWERED = String.raw`powered by|driven by|приводиться в рух|приводится в движение`;
const MOUNTED = String.raw`(?:mounted|installed|based|carried) on|встановл\p{L}* на|розміщ\p{L}* на|установл\p{L}* на|размещ\p{L}* на|на базі|на базе`;

interface Carried {
  what: string;
  verbs: string;
  nouns: string;
  /** The attributes the thing can have and a report can file under the system by mistake. */
  figures: RegExp;
}

const MUNITION: Carried = {
  what: "a munition it carries",
  verbs: CARRIES,
  nouns: String.raw`missiles?|rockets?|bombs?|munitions?|torpedo(?:es)?|projectiles?|shells?|interceptors?|drones?|uavs?|ракет(?!н)\p{L}*|бомб\p{L}*|боєприпас\p{L}*|боеприпас\p{L}*|торпед\p{L}*|снаряд\p{L}*|дрон\p{L}*`,
  figures:
    /^(?:range(?!\.(?:engagement|detection|link))|mission_range|speed|weight|dimension(?!\.caliber)|dimensions|endurance|accuracy)/,
};

const ENGINE: Carried = {
  what: "its engine",
  verbs: `${CARRIES}|${POWERED}`,
  nouns: String.raw`engines?|motors?|turbojets?|turbofans?|двигун\p{L}*|двигател\p{L}*|мотор\p{L}*`,
  // Not a launch or take-off weight: no engine has one.
  figures: /^(?:weight(?!\.(?:launch|mtow))|dimension|dimensions)/,
};

const CARRIED: readonly Carried[] = [
  MUNITION,
  ENGINE,
  {
    what: "a sensor it carries",
    verbs: CARRIES,
    nouns: String.raw`radars?|cameras?|sensors?|seekers?|lidars?|радар\p{L}*|рлс|камер\p{L}*|сенсор\p{L}*|датчик\p{L}*`,
    figures:
      /^(?:range(?!\.(?:engagement|detection|link))|weight(?!\.(?:launch|mtow))|dimension|dimensions)/,
  },
  {
    what: "the vehicle it is mounted on",
    verbs: MOUNTED,
    nouns: String.raw`trucks?|vehicles?|chassis|boats?|ships?|vessels?|шасі|шасси|вантажів\p{L}*|грузовик\p{L}*|автомоб\p{L}*|машин\p{L}*|кат(?:ер|ор)\p{L}*`,
    figures: /^(?:range(?!\.(?:engagement|detection|link))|speed|weight|dimension|dimensions|crew)/,
  },
];

/**
 * What ties the figure to the thing named just before it. After a comma only a word that points
 * back at that thing: "equipped with a camera, with a range of 40 km" goes on about the system.
 */
const AFTER_COMMA = String.raw`which|that|whose|each|як(?:ий|а|е|і|их|ими|ою|им)|котор\p{L}+|(?:дальність|вага|маса|довжина|швидкість) як(?:их|ої|ого)|(?:дальность|вес|масса|длина|скорость) котор(?:ых|ой|ого)`;
const TIE = String.raw`with|having|weighing|measuring|з|із|зі|що|вагою|масою|довжиною|дальністю|швидкістю|с|со|весом|массой|длиной|дальностью|скоростью`;

/**
 * After the verb: what the system is itself used as, or who uses it ("launched as a drone", "fired by
 * Iran", "используют как ударный дрон"). Then nothing is carried. One word may stand between, but not
 * the thing: "uses missiles as" is about the missiles.
 */
const usedAs = (nouns: string) =>
  String.raw`(?!(?:\s+(?!(?:${nouns})${end})[\p{L}-]+)?\s+(?:as(?! well)|by|як|как)${end})`;

/** Between two parts: nothing that ends the clause or hands the sentence back to the system. */
const within = (max: number) =>
  String.raw`(?:(?!${start}(?:it|its|and (?:has|can|is|flies)|while|but|він|вона|воно|його|її|он|она|оно|его|её|ее)${end}|${start}(?:allow|enabl|giv|let|дозвол|позвол|да[єею])\p{L}*)(?!,(?!\d))[^.;:!?]){0,${max}}?`;

const PATTERNS = CARRIED.map((c) => ({
  ...c,
  verb: new RegExp(`${start}(?:${c.verbs})${end}`, "giu"),
  // Read from the verb to the figure.
  tail: new RegExp(
    `^(?:${c.verbs})${end}${usedAs(c.nouns)}${within(80)}${start}(?:${c.nouns})${end}` +
      `(?:\\s+(?!(?:and|та|і|й|и)${end})[\\p{L}\\p{N}"'“”«»-]+){0,2}?\\s*` +
      `(?:\\(|,?\\s*${start}(?:${AFTER_COMMA})${end}|${start}(?:${TIE})${end})${within(80)}$`,
    "isu",
  ),
  counted: new RegExp(String.raw`^(?:\s+[\p{L}-]+){0,2}\s+(?:${c.nouns})${end}`, "iu"),
}));

/** The verb, the thing and the tie stand within this many characters before the figure. */
const REACH = 260;
/** Places the figure is looked for: post text is the writer's, and a figure can be repeated at will. */
const MAX_PLACES = 20;

/** The entry is itself the thing fired: every figure of it is its own. */
const isMunition = (d: Drone) => d.systemClass === "effector" || d.flightProfile === "ballistic";

/** An air-defence system or a launcher: its range, and only that, is that of the missiles it fires. */
const isLauncher = (d: Drone) =>
  d.systemClass === "complex" ||
  d.scope === "counter_uas" ||
  (d.scope === "other" && d.domain !== "Air");

const ownByNature = (d: Drone, semantic: string) =>
  isMunition(d) || (semantic.startsWith("range") && isLauncher(d));

/** Whether a figure of this kind can be a carried munition's and is not the entry's own by its nature. */
export const canBeMunitions = (drone: Drone, semantic: string): boolean =>
  MUNITION.figures.test(semantic) && !ownByNature(drone, semantic);

/** Whether a figure of this kind can be the engine's own rather than the system's. */
export const canBeEngines = (semantic: string): boolean => ENGINE.figures.test(semantic);

/** Whether an entry's reach is that of the missiles it fires: an air-defence system's own figure. */
export const reachOfItsMissiles = (drone: Drone, semantic: string): boolean =>
  semantic === "range.engagement" || (semantic.startsWith("range") && isLauncher(drone));

export interface CarriedFigure {
  what: string;
  /**
   * The entry may itself be a launcher, whose range this then is: most entries have no scope, and
   * Buk, С-400 and an unmanned boat look alike there. Then the second reader may settle it.
   */
  mayBeOwn: boolean;
}

/**
 * What the figure belongs to when it is not the system, as the sentence says it. Every place the
 * figure stands in the sentence must read so. `named` is false for a sentence taken for the system's
 * by the text around it ("It carries the MAM-L missile with a range of 8 km"), which need not name
 * it. `passage` is folded, as the identity check reads it.
 */
export function carriedFigure(
  drone: Drone,
  semantic: string,
  value: string,
  passage: string,
  named = true,
): CarriedFigure | undefined {
  const digits = figureDigits(value);
  if (!digits) return undefined;
  const kinds = PATTERNS.filter(
    (p) => p.figures.test(semantic) && !(p.what === MUNITION.what && ownByNature(drone, semantic)),
  );
  if (!kinds.length) return undefined;
  const figure = new RegExp(
    `(?<![\\d.,\\p{L}]|\\p{L}-)${digits.replace(/[.,]/g, "[.,]")}(?!\\d)`,
    "gu",
  );
  // "carries 8 missiles with a range of 8 km": the first is how many.
  const at = [...passage.matchAll(figure)]
    .map((m) => ({ from: m.index, after: passage.slice(m.index + m[0].length) }))
    .filter(({ after }) => !kinds.some((p) => p.counted.test(after)))
    .map((m) => m.from)
    .slice(0, MAX_PLACES);
  if (!at.length) return undefined;
  const names = catalogNames(drone);
  let what: string | undefined;
  for (const i of at) {
    const from = Math.max(0, i - REACH);
    const near = passage.slice(from, i);
    const thing = kinds.find((p) =>
      [...near.matchAll(p.verb)].some(
        (v) =>
          p.tail.test(near.slice(v.index)) &&
          (!named || names.some((n) => mentionsName(passage.slice(0, from + v.index), n))),
      ),
    )?.what;
    if (!thing) return undefined;
    what ??= thing;
  }
  if (!what) return undefined;
  return {
    what,
    mayBeOwn: what === MUNITION.what && semantic.startsWith("range") && drone.scope !== "unmanned",
  };
}

const MISSILES = String.raw`(?:missiles?|rockets?|projectiles?|ракет[аиы]|снаряд[иы]?)`;
const HAVE = String.raw`(?:weighs?|has|have|can(?! be)|measures?|flies|fly|reach(?:es)?|travels?|важ(?:ить|ать)|має|мають|розвива\p{L}+|весит|весят|имеет|имеют|развива\p{L}+)`;
/** From the subject to the figure, in one sentence and without handing it back to the system. */
const ON_THE_MISSILE = String.raw`(?:(?!${start}(?:it|its|the (?:system|vehicle|launcher)|він|вона|він|його|її|он|она|его|её|ее|комплекс\p{L}*|систем\p{L}*)${end})(?![.;](?!\d))[^!?]){0,140}`;
const SENTENCE_START = String.raw`(?:^|[.!?;…]\s|•\s)`;
/** "the missile weighs 65 kg at launch": only of a system that stands on the ground and fires them. */
const THE_MISSILE = new RegExp(
  `${SENTENCE_START}(?:(?:the|each|its|these|ця|ці|її|эта|эти|е[её])\\s)?${MISSILES}\\s${HAVE}${end}${ON_THE_MISSILE}$`,
  "iu",
);
/** "'s 9M330 and 9M331 missiles have a launch weight of 165 kg", read from the name on. */
const ITS_MISSILES = new RegExp(
  `^['’]s\\s(?:[\\p{L}\\p{N}./-]+\\s){0,5}${MISSILES}\\s${HAVE}${end}${ON_THE_MISSILE}$`,
  "iu",
);

/** Whether the text ends with the name: "the Kh-101 - Russia" does not end with Kh-101. */
const endsWithName = (text: string, name: string) =>
  mentionsName(text, name) &&
  !mentionsName(text.replace(/[\p{L}\p{N}]+[^\p{L}\p{N}]*$/u, ""), name);

/**
 * The same where the missile is itself the subject: "Tor-M1's 9M330 and 9M331 missiles have a launch
 * weight of 165 kg", and of an air-defence vehicle "The missile weighs 65 kg at launch".
 */
export function munitionsOwnFigure(
  drone: Drone,
  semantic: string,
  value: string,
  passage: string,
): CarriedFigure | undefined {
  const digits = figureDigits(value);
  // How fast a target the system can hit is the system's own, however the sentence puts it.
  if (!digits || !canBeMunitions(drone, semantic) || /^(?:range|speed\.target)/.test(semantic))
    return undefined;
  const onGround = drone.scope === "counter_uas" && drone.domain === "Land";
  const names = catalogNames(drone);
  const figure = new RegExp(
    `(?<![\\d.,\\p{L}]|\\p{L}-)${digits.replace(/[.,]/g, "[.,]")}(?!\\d)`,
    "gu",
  );
  const at = [...passage.matchAll(figure)].slice(0, MAX_PLACES);
  const missiles = ({ index }: { index: number }) => {
    const near = passage.slice(Math.max(0, index - REACH), index);
    const of = THE_MISSILE.exec(near)?.[0];
    // Where the system is named again the sentence has gone back to it.
    if (onGround && of && !names.some((n) => mentionsName(of, n))) return true;
    return [...near.matchAll(/['’]s\s/gu)].some(
      (m) =>
        ITS_MISSILES.test(near.slice(m.index)) &&
        names.some(
          (n) =>
            endsWithName(near.slice(Math.max(0, m.index - 40), m.index), n) &&
            !mentionsName(near.slice(m.index), n),
        ),
    );
  };
  return at.length && at.every(missiles) ? { what: MUNITION.what, mayBeOwn: false } : undefined;
}
