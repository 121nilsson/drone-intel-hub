import type { IncidentKind, SystemRole } from "./types";

/**
 * Whether a report's sentence says that a system was what was hit or shot down, from the sentence
 * and the system's names alone. The extraction files an event under every system it names, so "a
 * strike on a Buk-M3" and "a strike with a Lancet" look the same without this. Only the two clear
 * wordings are told; anything else says nothing, and is shown without a role.
 */

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const QUOTES = /[«»"“”„‘’']/g;
const START = "(?<![\\p{L}\\d])";
const END = "(?![\\p{L}\\d])";

/** A name as reports write it: any hyphen, a plural or a case ending. */
function nameIn(names: readonly string[]): string | undefined {
  const forms = names
    .map((n) => n.replace(QUOTES, "").trim())
    .filter((n) => n.length >= 3)
    .sort((a, b) => b.length - a.length)
    .map((n) => escaped(n).replace(/\\?-|\s+/g, "[-‑–\\s]?"));
  return forms.length ? `${START}(?:${forms.join("|")})(?:\\p{L}{1,3})?${END}` : undefined;
}

const HIT =
  "(?:hit|hits|struck|strikes? on|strikes?(?!\\s+(?:drones?|UAVs?|missiles?|aircraft|groups?))|destroy(?:ed|s|ing)?|destruction|damaged?|attacked|targeted|taken out|took out|knocked out|loss|eliminated|(?:враз|ураз|уражен|знищ|знищен|пораз|поражен|уничтож)\\p{L}*|удар\\p{L}* по)";
const DOWN =
  "(?:shot down|shoots? down|shooting down|downed|downing|downs|intercepted|interception|brought down|bringing down|(?:збив|збил|збит|сбил|сбив|сбит|перехоп|перехват|уничтож|знищ)\\p{L}*)";
/**
 * What may stand between the verb and the name: a count, an article, whose it is and what kind of
 * thing. Any other word and the name may be what did it ("hit by a Lancet", "ударом расчета
 * «Ланцет»") or beside the point ("struck when FP-1 drones flew over"), and nothing is said.
 */
const BEFORE_NAME =
  "(?:of\\s+)?(?:(?:at least|up to|about|nearly)\\s+)?(?:(?:\\d+|one|two|three|four|five|several|some|all|another)\\s+(?:of\\s+)?)?(?:(?:the|an?|its|their|his|this|that)\\s+)?(?:(?:\\d+|first|second|rare|new|modern|expensive|valuable|entire|whole|\\p{L}+-made|russian?(?:['’]s)?|ukrain(?:e|ian)(?:['’]s)?|enemy|occupiers?['’]|north korean|iranian|american|soviet|air defen[cs]e|anti-aircraft|surface-to-air|self-propelled|multiple|long-range|short-range|medium-range|strategic|attack|strike|reconnaissance|kamikaze|jet-powered|radars?|stations?|systems?|complex|launchers?|vehicles?|aircraft|planes?|helicopters?|fighters?|jets?|bombers?|drones?|UAVs?|howitzers?|tanks?|missiles?|(?:рос|ворож|вражеск|враж|украинс|українс|зенит|зеніт|ракетн|пусков|разведыват|розвідув|ударн|реактивн|радиолокац|радіолокац|установк|комплекс|систем|станц|вертол|вертоліт|гелікоптер|самол|літак|беспилотн|безпілотн|дрон)\\p{L}*|ЗРК|ЗРПК|РЛС|РСЗО|РСЗВ|САУ|БпЛА|БПЛА|одн\\p{L}*|два|дві|две|три)\\s+){0,6}";
/** The name's own thing and where it stood, before "was hit". */
const AFTER_NAME =
  "(?:(?:drones?|UAVs?|missiles?|radars?|stations?|systems?|complex|launchers?|vehicles?|aircraft|planes?|helicopters?|fighters?|jets?|bombers?|howitzers?|tanks?|air defen[cs]e|anti-aircraft|surface-to-air|missile)\\s+){0,4}(?:(?:in|near|at|over|on)\\s+(?:the\\s+)?(?:occupied\\s+)?(?:\\p{Lu}[\\p{L}'’-]+\\s+){1,3}(?:(?:region|oblast|district|airfield|airbase)\\s+)?)?";
/** After the name, what makes it a thing or the crew of the system and not the system. */
const THING_OF =
  "(?!\\s+(?:drone\\s+|missile\\s+|UAV\\s+)?(?:plants?|factor(?:y|ies)|depots?|facilit(?:y|ies)|sites?|bases?|storage|warehouses?|workshops?|production|assembly|components?|parts?|launch|crews?|operators?|units?|brigades?|battalions?|drones? (?:hit|struck)|missiles? hit|hit|struck)(?!\\p{L}))";

/** "Сбит", "збито", "уничтожены": what follows can be who did it, "сбит ЗРК «Бук»". */
const WAS_DONE =
  /^(?:уражен|знищен|збит|перехоплен|поражен|уничтожен|сбит|перехвачен)(?:о|а|ы|и|і)?$/iu;
/** An adjective in the case of the thing itself: "знищено російський ЗРК «Бук»". */
const THING_ITSELF = /\p{L}(?:ий|ый|і|ые|их|ых|ую)(?!\p{L})/iu;
/** The case of the means: "дроном «Ланцет»", "ракетами", "системой". */
const BY_MEANS = /[а-яіїєґ]{2}(?:ом|ем|єм|ою|ею|єю|ой|ами|ями|им|ым|ими|ыми)(?!\p{L})/iu;

/** The name after a Russian or Ukrainian verb is what did it, or could be. */
function isDoer(
  [, verb = "", between = "", name = ""]: RegExpExecArray,
  names: readonly string[],
): boolean {
  if (WAS_DONE.test(verb) && !THING_ITSELF.test(between)) return true;
  const isForm = names.some(
    (n) => n.replace(QUOTES, "").trim().toLowerCase() === name.toLowerCase(),
  );
  return BY_MEANS.test(between) || (!isForm && BY_MEANS.test(name));
}

export function systemRole(
  kind: IncidentKind,
  quote: string,
  names: readonly string[],
): SystemRole | undefined {
  if (kind !== "strike" && kind !== "shootdown") return undefined;
  const name = nameIn(names);
  if (!name) return undefined;
  const q = quote.replace(QUOTES, "").replace(/\s+/g, " ");
  if (!new RegExp(name, "iu").test(q)) return undefined;
  const verb = kind === "strike" ? HIT : DOWN;
  const role: SystemRole = kind === "strike" ? "hit" : "shot_down";
  const passive = new RegExp(
    `${name}\\s+${AFTER_NAME}(?:was|were|has been|have been|had been)\\s+(?:\\p{L}+\\s+){0,2}(?:hit|struck|destroyed|damaged|taken out|shot down|downed|intercepted)${END}`,
    "iu",
  );
  const object = new RegExp(`${START}(${verb})\\s+(${BEFORE_NAME})(${name})${THING_OF}`, "iu").exec(
    q,
  );
  return passive.test(q) || (object && !isDoer(object, names)) ? role : undefined;
}
