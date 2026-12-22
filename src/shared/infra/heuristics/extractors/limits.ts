import { alt, type Lexicon } from "@/shared/lexicons";
import { figuresOf, type Figure } from "../figures";
import { SPEED_UNITS, sentenceBefore } from "./common";

/**
 * Speeds that are no system's: a limit somebody sets ("a speed limit of 161 km/h") and the speed
 * at which a radio link works or drops ("the connection is lost above 161 km/h"). A limit of the
 * system's own ("limited to 160 km/h by its engine") is its speed.
 */
const list = (k: keyof Lexicon["speedLimits"]) => alt((l) => l.speedLimits[k]);
const word = (frag: string) => String.raw`(?<!\p{L})${frag}(?!\p{L})`;

const LIMIT = word(list("limits"));
const LINK = word(list("links"));
const LOST = word(list("lost"));
const OWN = word(list("own"));
const OWN_PART = word(list("ownParts"));

/** A new item with a speed of its own after the limit: "a limit of 5 km and a speed of 90 km/h". */
const NEXT_SPEED = String.raw`(?:,|(?<!\p{L})(?:and|with|та|і|й|и|з|із|с|со)(?!\p{L}))[^\d]*(?:speed|швидк|скорост)`;
/** Nor what moves after it: "in restricted airspace the drone flies at 100 km/h". */
const LIMIT_BEFORE = new RegExp(
  String.raw`${LIMIT}(?!.*(?:${NEXT_SPEED}|${word(list("moves"))}))[^\d]{0,60}$`,
  "iu",
);
/** "161 km/h speed limit", "450 kph Starlink limit". */
const LIMIT_AFTER = new RegExp(String.raw`^\)?(?:[\s-]\p{L}+){0,2}[\s-]${LIMIT}`, "iu");
/**
 * A limit of the system's own: "its top speed is limited to", "limited by the engine to", and after
 * the figure "by its engine". Not any "their" near it: "the terminals to 160 km/h did not stop their
 * work". And not where a link is what has the speed.
 */
const OWN_LIMIT = new RegExp(
  String.raw`${OWN}\s+(?:\p{L}+\s+){0,2}(?:speed|швидк|скорост)|${OWN_PART}`,
  "iu",
);
const OWN_AFTER = new RegExp(
  String.raw`^\)?\s(?:(?:speed\s)?limit\s)?(?:(?:by|of)\s${OWN}|(?:(?:by|of|the|${OWN})\s)*${OWN_PART})`,
  "iu",
);
const ABOUT_LINK = new RegExp(LINK, "iu");

/** "Terminals moving at speeds above": the link itself is what has the speed. */
const LINK_AT = new RegExp(
  String.raw`(?<by>(?<!\p{L})(?:via|over|through|by|using|with|has|have|carr\p{L}+|через|по|з|із|с|со|має|имеет|нес\p{L}+)\s+(?:\p{L}+\s+){0,3})?${LINK}(?<between>[^\d]*)$`,
  "iu",
);
const AT =
  /(?<!\p{L})(?:at|above|beyond|over|exceeding|на|при|со|зі|з|із|с|понад|свыше)(?!\p{L})/iu;
const LINK_LOST = new RegExp(
  String.raw`${LINK}[^\d.!?;\n]{0,60}${LOST}|${LOST}[^\d.!?;\n]{0,40}${LINK}`,
  "iu",
);
const MOVES = new RegExp(word(list("moves")), "iu");
const WHEN = new RegExp(word(list("when")), "iu");
const CLAUSE = /[,;:]|(?<!\p{L})(?:and|while|but|та|але|но)(?!\p{L})/iu;

function limits(before: string, after: string): boolean {
  const own = OWN_AFTER.test(after) || (OWN_LIMIT.test(before) && !ABOUT_LINK.test(before));
  if ((LIMIT_BEFORE.test(before) || LIMIT_AFTER.test(after)) && !own) return true;
  // "The drone reached 161 km/h before the link dropped" is the drone's speed; "the link drops
  // when the drone reaches 161 km/h" is the link's limit.
  const moves = MOVES.test(before);
  if (LINK_LOST.test(before) || LINK_LOST.test(after)) return !moves || WHEN.test(before);
  const link = LINK_AT.exec(before)?.groups;
  return (
    !!link &&
    link["by"] === undefined &&
    !moves &&
    !CLAUSE.test(link["between"]!) &&
    AT.test(link["between"]!)
  );
}

export function limitFigures(raw: string): Figure[] {
  return figuresOf(raw).filter(
    (f) =>
      (SPEED_UNITS as readonly string[]).includes(f.unit) &&
      limits(sentenceBefore(raw, f.start), /^[^.!?;\n]{0,120}/u.exec(raw.slice(f.tail))![0]),
  );
}
