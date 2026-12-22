/**
 * Wording that says something was hit, shot down, blown up or taken, in English, Russian and
 * Ukrainian. It decides only whether a post is worth a model call, never what happened: the reader
 * does. Written from the posts of November and December 2026. Not the lexicons' `strike` verbs,
 * which say what a system can reach.
 *
 * Each entry is the start of a word; one that ends in "$" is the whole word. A space is any white
 * space. Words for the dead and the wounded are left out: with them came obituaries and hospitals,
 * and an attack that hurt someone is called an attack in the same post.
 */
const EN = [
  "struck$",
  "strikes?$",
  "airstrike",
  "attack(?:s|ed)?$",
  "hits?$",
  "hitting$",
  "shelled$",
  "shelling$",
  "bombed$",
  "bombing",
  "bombard",
  "shot down$",
  "shoots? down$",
  "shooting down$",
  "down(?:ed|s)$",
  "intercept(?:s|ed)$",
  "neutrali[sz]ed$",
  "destroy(?:s|ed)$",
  "explosions?$",
  "exploded$",
  "blasts?$",
  "debris$",
  "ablaze$",
  "on fire$",
  "set fire",
  "caught fire$",
  "crashed$",
  "sank$",
  "sunk$",
  "captured$",
  "seized$",
  "drones? (?:spotted|sighting)",
];

const RU = [
  "удар(?:а|у|ы|е|ом|ов|ам|ами|ах)?$",
  "ударил",
  "нан[её]с(?:ли|ла|ён|ен|ены)?$",
  "атакова(?:л|н|в)",
  "атаку(?:ет|ют)$",
  "атак(?:а|и|е|у|ой|ами|ах)?$",
  "поразил",
  "пораж[её]н",
  "огнев[а-яё]+ поражени",
  "попадани[еяй]",
  "прил[её]т(?:а|е|ы|у|ов|ом|ами)?$",
  "взрыв(?!ч)",
  "взорва",
  "сбит(?:а|о|ы|ых|ым|ии|ие)?$",
  "сбил[аио]?$",
  "уничтожен[аоы]?$",
  "уничтожил",
  "перехва(?:чен|тил)",
  "обстрел",
  "обломк",
  "загорел",
  "пожар",
  "захвачен",
  "захватил",
  "трофе[йя]",
];

const UK = [
  "удар(?:и|ів|ам)$",
  "вдари",
  "завда(?:ли|ла|в|но)$",
  "атакува",
  "атаку(?:є|ють)$",
  "атак(?:і|ою)$",
  "урази(?:л|в)",
  "уражен",
  "влучи(?:л|в)",
  "влучан",
  "при(?:льо|лі)т(?:и|ів|у)?$",
  "вибух(?!ов|івк)",
  "підірва",
  "збит(?:а|о|і|их|тя)?$",
  "зби(?:ли|ла|в)$",
  "знищен",
  "знищи(?:л|в)",
  "перехоп(?:лен|ил|ив)",
  "обстріл",
  "уламк",
  "пожеж",
  "захоплен",
  "захопи(?:л|в)",
];

const INCIDENT_WORDS = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[...EN, ...RU, ...UK]
    .map((w) => w.replace(/ /g, "\\s+").replace(/\$$/, "(?![\\p{L}\\p{N}])"))
    .join("|")})`,
  "iu",
);

/** The same words in the name of a thing or an ability: "carrier strike group", "attack drone". */
const NOT_EVENTS =
  /\b(?:carrier|deep|long[- ]range|precision|first)[- ]strikes?\b|\bstrike[- ](?:groups?|fighters?|aircraft|drones?|capabilit\w+|missiles?|teams?|range|weapons?)\b|\battack[- ](?:submarines?|helicopters?|aircraft|craft|drones?|uavs?)\b|\bhits? (?:a )?(?:record|market)\b|\bcyber[- ]?attacks?\b/giu;

/** The text has wording of an incident. */
export const hasIncidentWords = (text: string): boolean =>
  INCIDENT_WORDS.test(text.replace(NOT_EVENTS, " "));
