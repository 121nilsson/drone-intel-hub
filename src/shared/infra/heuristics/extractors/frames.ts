import { alt, type Lexicon } from "@/shared/lexicons";
import { figuresOf } from "../figures";
import {
  MASS_UNITS,
  REACH_UNITS,
  TIME_UNITS,
  sentenceBefore,
  type AddSpec,
  type Filed,
  type Taken,
} from "./common";

/**
 * Figures stated by what the system does instead of by a named property: "can hit targets up to
 * 1,500 km away", "здатний перевозити до 200 кг", "may stay airborne for up to 30 hours".
 */
type Verb = keyof Lexicon["verbs"];

// Not after a hyphen: "low-flying threats" states no flight.
const word = (frag: string) => String.raw`(?<![\p{L}-])${frag}(?!\p{L})`;
/** "With a range of", "із дальністю": the thing before it has that range, so the verb does not. */
const PROPERTY = /(?<!\p{L})with (?:an? )?(?:\p{L}+ ){0,2}range|дальн\p{L}*ю(?!\p{L})/iu;
/** "Altitudes of up to 20 km" after a reach, "up to 6 km high": a height. */
const HEIGHT = /(?:altitude|height|висот|высот)\p{L}*[^\d]*$/iu;
const HIGH = /^\s*(?:in altitude|high|above)/iu;
const verbs = (...kinds: Verb[]) =>
  new RegExp(kinds.map((k) => `(?<${k}>${word(alt((l) => l.verbs[k]))})`).join("|"), "giu");

const REACH_VERB = verbs("strike", "engage", "detect", "control", "travel", "carry");
const CARRY_VERB = verbs("carry");
const STAY_VERB = verbs("stay");

const FILED: Record<Verb, Filed> = {
  strike: ["range", "Range"],
  travel: ["range", "Range"],
  engage: ["engagement_range", "Engagement range"],
  detect: ["detection_range", "Detection range"],
  control: ["link_range", "Control link range"],
  carry: ["payload", "Payload capacity"],
  stay: ["endurance", "Endurance"],
};

const CAN = new RegExp(word(alt((l) => l.can)), "iu");
const AIR = new RegExp(word(alt((l) => l.airTarget)), "iu");
const GROUND = new RegExp(word(alt((l) => l.groundTarget)), "iu");
const LIMIT = String.raw`(?<!\p{L})${alt((l) => l.limit)}\s*`;
const LIMITED = new RegExp(`${LIMIT}$`, "iu");
const AT_DISTANCE = new RegExp(
  String.raw`(?<!\p{L})${alt((l) => l.distance)}(?:\s+(?:of|в|у))?\s*(?:${LIMIT})?$`,
  "iu",
);
/** "At a range of", not "with a range of": where something is done, not how far the system goes. */
const LOCATIVE = /(?<!\p{L})(?:at|to|from|out to|на|с|з|зі)\s+(?:an?\s+|the\s+)?(?:\p{L}+\s+)?$/iu;
const FROM_PLACE = new RegExp(String.raw`^\s*${alt((l) => l.fromPlace)}(?!\p{L})`, "iu");
/** What is done to the system, or by its enemy, says nothing about its reach. */
const HAS = /(?<!\p{L})(?:has|have|with|имеет|має)(?!\p{L})/iu;

interface Said {
  kind: Verb;
  /** From the verb to the figure. */
  after: string;
  before: string;
}

function lastVerb(re: RegExp, sentence: string): Said | undefined {
  let last: Said | undefined;
  for (const m of sentence.matchAll(re)) {
    const kind = (Object.keys(m.groups!) as Verb[]).find((k) => m.groups![k] !== undefined)!;
    last = {
      kind,
      after: sentence.slice(m.index + m[0].length),
      before: sentence.slice(0, m.index),
    };
  }
  return last;
}

/** A strike on what flies is an engagement; an engagement of a ground target is a reach. */
function reachFiled({ kind, after }: Said): Filed {
  if (kind === "strike" && AIR.test(after)) return FILED.engage;
  if (kind === "engage" && GROUND.test(after) && !AIR.test(after)) return FILED.strike;
  // "Can carry 15 kg over a distance of 50 km" says how far it goes.
  return FILED[kind === "carry" ? "travel" : kind];
}

/** "Carries another 2,000 pounds" is a change, "identifies them at 100 m" is not detection. */
const ANOTHER = /(?<!\p{L})(?:another|additional|extra|ще|ещё|еще)(?!\p{L})/iu;
const IDENTIFIES = /(?:identif|recogni|classif|распозна|розпізна|идентиф|ідентиф)\p{L}*/iu;

/** What a "range" is the range of, by the verb of its sentence: "detects drones at a range of". */
export function reachOf(said: string, sentence: string): Filed | undefined {
  const verb = LOCATIVE.test(sentence) ? lastVerb(REACH_VERB, sentence) : undefined;
  return verb && !HAS.test(verb.after) ? reachFiled(verb) : FILED.travel;
}

export function extractFrames(raw: string, add: AddSpec, taken: Taken) {
  for (const f of figuresOf(raw)) {
    if (taken.has(f) || f.hyphened) continue;
    const is = (units: readonly string[]) => units.includes(f.unit);
    const re = is(REACH_UNITS)
      ? REACH_VERB
      : is(MASS_UNITS)
        ? CARRY_VERB
        : is(TIME_UNITS)
          ? STAY_VERB
          : undefined;
    if (!re) continue;
    const sentence = sentenceBefore(raw, f.start);
    const verb = lastVerb(re, sentence);
    if (!verb || verb.after.length > 90) continue;
    const limited = LIMITED.test(verb.after);
    const distance = re === REACH_VERB && AT_DISTANCE.test(verb.after);
    if (PROPERTY.test(verb.after) || ANOTHER.test(verb.after)) continue;
    if (verb.kind === "detect" && IDENTIFIES.test(verb.after)) continue;
    const near = verb.after.trim().split(/\s+/).length <= 3;
    if (!limited && !distance && !(near && CAN.test(verb.before.slice(-40)))) continue;
    if (!limited && !CAN.test(verb.before.slice(-60))) continue;
    if (re === REACH_VERB) {
      const next = raw.slice(f.tail, f.tail + 24);
      if (FROM_PLACE.test(next) || HIGH.test(next) || HEIGHT.test(verb.after)) continue;
      // Metres are a reach only for what sees or shoots; "flies up to 300 m" is a height.
      if (f.unit === "m" && !(distance && (verb.kind === "engage" || verb.kind === "detect")))
        continue;
    }
    const [key, label] = re === REACH_VERB ? reachFiled(verb) : FILED[verb.kind];
    taken.add(f);
    const from = f.start - verb.after.length;
    add(key, label, f.value, f.unit, raw.slice(from, f.end).trim());
  }
}
