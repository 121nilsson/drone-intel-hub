import { postedAt } from "@/entities/dispatch/post-time";
import { resolveEventDate } from "@/entities/drone/reported-events";
import { outletKey } from "@/entities/source/outlet-record";
import { foldName } from "./place-name";
import { weekdayBefore } from "./stated-day";
import type { IncidentDraft, IncidentSystem, PlaceResult } from "./types";

/**
 * The nightly count of Russian drones against Ukraine, as its air force gives it every morning and
 * outlets pass it on: how many were launched, how many shot down or suppressed. One number for a
 * night and a whole country, so it is no incident; filed as incidents it became a dozen rows
 * a night without a place. Read from the posts' words by rule, no model. Pure.
 */

/** One post's word on one night. */
export interface RaidReport {
  postId: string;
  /** "Outlet · https://…", as an incident's report has it. */
  source: string;
  reportedOn: string;
  launched?: number;
  /** Shot down or suppressed: the air force counts the two together. */
  stopped?: number;
  /** The sentences the figures stand in. */
  quote: string;
}

export interface RaidNight {
  /** The ISO day the night ended on: "the night to 20 December". */
  night: string;
  launched?: number;
  stopped?: number;
  outlets: number;
  reports: RaidReport[];
  /** Systems the main extraction filed under these reports. */
  systems: IncidentSystem[];
}

export interface RaidPost {
  id: string;
  sourceName: string;
  url: string;
  text: string;
  publishedAt?: string;
  createdAt: string;
}

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);

/** Under this a figure is a region's or a town's, not the country's night. */
const LEAST = 20;

const NOT_AN_END =
  "(?<!\\b(?:[ap]\\.m|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Gen|Col|Lt|Mr|St|No|U\\.S)\\.)";
const SENTENCE_END = new RegExp(`${NOT_AN_END}(?<=[.!?]["”»]?)\\s+(?=["“«‘(]?[\\p{Lu}\\d])`, "u");

const DRONES =
  "(?:drones?|UAVs?|unmanned|БПЛА|БпЛА|дрон\\p{L}*|беспилотник\\p{L}*|безпілотник\\p{L}*)";
/** Up to six words of what kind of drone, none of them another count's thing. */
const KIND =
  "(?:(?!(?:cruise|ballistic|missiles?|bombs?|of|and|were|was|had|over|jets?|jet-powered|реактивн\\p{L}*|ракет\\p{L}*)(?!\\p{L}))[\\p{L}’'‘“”\"/-]+\\s+){0,6}?";
const N = "(\\d{1,3}(?:,\\d{3})+|\\d{2,4})";
const DOWN =
  "(?:shot down|shoot down|downed|down|suppressed|neutrali[sz]ed|intercepted|destroyed|jammed|(?<!\\p{L})(?:сбит\\p{L}*|подавлен\\p{L}*|збит\\p{L}*|збил\\p{L}*|подавил\\p{L}*))";
const re = (s: string) => new RegExp(s, "iu");

/** "69 of the 98 drones", after a word for shooting down. */
const OF_THE = re(
  `${DOWN}\\s+${N}\\s+(?:(?:out\\s+)?of|зі?|із|из|с)\\s+(?:the\\s+)?${N}\\s+${KIND}${DRONES}`,
);
/** "jets made up 109 of the 139 drones Russia launched". */
const PART_OF = re(`${N}\\s+of\\s+the\\s+${N}\\s+${KIND}${DRONES}`);
const LAUNCHED = [
  re(
    `(?<![\\p{L}-])(?:launched|fired|attacked|attacks?|using|used|involv(?:ed|ing)|alongside|along with|as well as)\\s+(?:a total of\\s+)?${N}\\s+${KIND}${DRONES}`,
  ),
  re(`launched\\s+${N}\\s+attacks\\s+using`),
  re(
    `(?<![\\p{L}-])(?:launched|using|with|involving)\\s+[^.\\d]{0,80}missiles\\s+and\\s+${N}\\s+${KIND}${DRONES}`,
  ),
  re(
    `(?:выпу(?:щен|ст)\\p{L}*|запу(?:щен|ст)\\p{L}*|випу(?:щен|ст)\\p{L}*|атак\\p{L}*)\\s+${N}\\s+${KIND}${DRONES}`,
  ),
];
/** "Attacked … with 154 drones": anybody attacks, so the sentence has to say that Russia did. */
const ATTACKED_WITH = re(
  `(?<!\\p{L})(?:attack|assault|strike|struck|raid|pound|hit|target)\\p{L}*\\s+[^.\\d]{0,60}?with\\s+(?:a total of\\s+)?${N}\\s+${KIND}${DRONES}`,
);
const RUSSIA_ACTS = /Russia|Moscow|Kremlin|enemy|invaders?|occupiers?/iu;
/** What else was shot down, counted before the drones: "three Kh-59/69 missiles and". */
const OTHERS = "(?:(?!including|(?<![\\p{L}-])launched)[^.\\d])";
const STOPPED = [
  re(`${DOWN}\\s+${N}\\s+of\\s+them`),
  re(`${DOWN}\\s+(?:${OTHERS}{0,40}?\\d+${OTHERS}{1,40}?){0,4}?${N}\\s+${KIND}${DRONES}`),
  re(`${N}\\s+${KIND}${DRONES}\\s+(?:had been|have been|were)\\s+${DOWN}`),
  re(`${DOWN}\\s+${N}\\s*(?=[,.])`),
];
/** "nearly 1,600", "more than 80": not a count of one night's report. */
const ROUGH =
  /(?:most of(?: the)?|nearly|almost|about|around|over|than|roughly|some|up to|почти|более|понад|майже)\s+$/iu;

/** Totals of a week or a month, a rate, and the other side's claims. */
const OTHER_COUNT =
  /(?<!\p{L})(?:weeks?|months?|per day|a day|a night|per night|averag\p{L}*|since (?:January|February|March|April|May|June|July|August|September)|недел\p{L}*|тиж\p{L}*|мес[яі]ц\p{L}*|between \p{L}+ \d|24 hours|(?:in|throughout|during) (?:January|February|March|April|May|June|July|August|September|October|November|December)(?!\.? \d))(?!\p{L})|\d\s*[–-]\s*\d+ (?:November|December|January|February|March|April|May|June|July|August|September|October)[^.]*(?:said|reported)/iu;
const RUSSIAN_SIDE =
  /Russia (?:said|says|claimed|claims)|its (?:own )?air defen[cs]|(?<!(?:on|against|at|across|over) )(?:Ukraine|Kyiv|Kiev|Ukrainian (?:forces|troops|military))(?: ha[sd])? (?:launched|attacked|fired|sent|struck|targeted)|(?:at|against|on|over) (?:Russia(?!['’\p{L}-])|Russian (?!forces|drones)|Moscow|Crimea)|Ukrainian (?:[\p{L}-]+ ){0,3}(?:drones?|UAVs?)|Russia(?:n|['’]s)? (?:air defen[cs]es?|defen[cs]e ministry|ministry of defen[cs]e)|Moscow (?:says|said|claim)|(?:дронов|БПЛА|беспилотников) противника|вражеских (?:БПЛА|беспилотник)|(?:украинск|українськ)\p{L}*\s+(?:БПЛА|БпЛА|беспилот|безпілот|дрон)|Минобороны|Міноборони Росії|(?:над|в)\s+(?:регион\p{L}*|территори\p{L}*)\s+(?:РФ|Росси)/iu;
/** Such a claim goes on into the sentences after it that name nobody else. */
const RUSSIAN_CLAIM =
  /Russia(?:n|['’]s)? (?:said|says|claimed|claims|(?:defen[cs]e ministry|ministry of defen[cs]e))|Moscow (?:says|said|claim)|Минобороны/iu;
const NAMES_A_SIDE = /Ukrain|Russia|Kyiv|Air Force|enemy|Украин|Україн|Повітрян|ворог|против/iu;
/** Straight after the count, a part of the country: "24 drones over the Dnipropetrovsk region". */
const IN_ONE_PART =
  /^[^.,;]{0,40}?(?<!\p{L})(?:(?:over|in|at|against|on|toward|towards|targeting)\s+(?:the\s+)?(?:region|oblast|city|(?!Ukrain|Russia|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\p{L}*\.?\s+\d)\p{Lu})|над\s+(?!Укра)\p{Lu})/u;
/** The sentence is about an attack on one part of the country. */
const ON_ONE_PART =
  /(?:attack|assault|strike)s?\s+(?:on|against)\s+(?:the\s+)?(?!Ukrain)(?:\p{Lu}[\p{L}'’-]+\s+){1,2}(?:region|oblast|district|city)/u;
/** The count of one region, named before it: "In Kyiv region air defense shot down 34 drones". */
const FROM_ONE_PART =
  /^(?:In|Over|Across)\s+(?:the\s+)?(?!Ukrain)(?:\p{Lu}[\p{L}'’-]+\s+){1,2}(?:region|oblast|district|city)|^(?:У|В|На|Над)\s+\p{Lu}\p{L}+\s+(?:област|обл|районі|районе)/u;
/** A raid by day, which the air force counts for itself. */
const DAY_HOURS =
  /(?<!\p{L})(?:from|between|з|із|с)\s+(?:(?:0?[6-9]|1[0-2])[:.]\d\d(?:\s*a\.?m\.?)?|\d{1,2}(?::\d\d)?\s*a\.?m\.?)\s+(?:to|until|till|and|до|по)\s/iu;
const DAYTIME =
  /(?<!\p{L})(?:during the day|daytime|daylight|this afternoon|протягом дня|впродовж дня|удень|вдень|в течение дня|дн[её]м)(?!\p{L})/iu;
const THEN_DOWN = re(`^\\s*(?:were\\s+|had been\\s+)?${DOWN}`);
/** Whose report it is. Without it a count is anybody's. */
const AIR_FORCE =
  /Ukrain[^.]{0,40}(?:air force|air defen[cs]e)|air force[^.]{0,40}Ukrain|air defen[cs]e forces|UAF|повітрян\p{L}* сил|воздушн\p{L}* сил|ВВС/iu;
/** Any country has one: Ukraine's only in a post that is about Ukraine. */
const AN_AIR_FORCE = /the Air Force (?:reported|said|counted)/iu;
const AGAINST_UKRAINE =
  /Russia|Moscow|enemy|invaders?|росі|росси|ворог|враг|противник|украин|україн/iu;

const MONTH = "\\p{L}{3,9}\\.?";
const DATE = `((?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}|${MONTH}\\s+\\d{1,2})(?!\\s*[-–/]\\s*\\d))`;
const WEEKDAY = "(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)";
/** The day the evening of the attack was. */
const EVENING = [
  re(`evening of\\s+(?:${WEEKDAY},?\\s+)?${DATE}`),
  re(
    `(?:1[789][:.]\\d\\d|[5-9](?:[:.]\\d\\d)?\\s*p\\.?m\\.?)\\s+(?:on\\s+)?(?:${WEEKDAY},?\\s+)?${DATE}`,
  ),
];
const EVENING_WEEKDAY = re(`(?:6|six)\\s*p\\.?m\\.?\\s+(?:on\\s+)?(${WEEKDAY})(?!,?\\s+${DATE})`);
/** The day the night ended on. */
const TWO_DAYS = [
  re(
    `(?:night of|overnight on|attacks? on|night on)\\s+(${MONTH})\\s+\\d{1,2}\\s*[-–/]\\s*(\\d{1,2})`,
  ),
  re(`(?:night of|overnight on|night on)\\s+\\d{1,2}\\s*[-–/]\\s*(\\d{1,2})\\s+(${MONTH})`),
];
const MORNING = [
  re(`overnight\\s+(?:on|into)\\s+(?:${WEEKDAY},?\\s+)?${DATE}`),
  re(`(?:on\\s+)?the\\s+night\\s+(?:of|to)\\s+(?:${WEEKDAY},?\\s+)?${DATE}`),
  re(`(?:в\\s+ночь|у\\s+ніч|в\\s+ніч)\\s+на\\s+${DATE}`),
];
const INTO_WEEKDAY = re(`overnight\\s+(?:on|into)\\s+(${WEEKDAY})`);
/** An agency's name before its first sentence. */
const BYLINE = /^.{0,60}News Agency\s+/u;
const OVERNIGHT = /(?<!\p{L})overnight(?!\p{L})|минувшей ночью|этой ночью|вночі|цієї ночі/iu;

/** The night a sentence speaks of, as the day it ended on. */
function nightOf(s: string, publishedAt: string | undefined, posted: string): string | undefined {
  const day = (wording: string) => {
    const d = resolveEventDate(wording, publishedAt ?? posted);
    return d?.length === 10 ? d : undefined;
  };
  const first = (patterns: readonly RegExp[], read: (m: RegExpExecArray) => string | undefined) => {
    for (const p of patterns) {
      const m = p.exec(s);
      const d = m && read(m);
      if (d) return d;
    }
    return undefined;
  };
  const evening =
    first(EVENING, (m) => day(m[1]!)) ??
    first([EVENING_WEEKDAY], (m) => weekdayBefore(m[1], posted));
  if (evening) return addDays(evening, 1);
  return (
    first(TWO_DAYS, (m) => day(`${m[1]} ${m[2]}`)) ??
    first(MORNING, (m) => day(m[1]!)) ??
    first([INTO_WEEKDAY], (m) => weekdayBefore(m[1], posted)) ??
    (OVERNIGHT.test(s) ? posted : undefined)
  );
}

function figure(
  s: string,
  patterns: readonly RegExp[],
  not: (rest: string) => boolean,
): number | undefined {
  for (const p of patterns) {
    const m = p.exec(s);
    if (!m) continue;
    const at = m.index + m[0].lastIndexOf(m[1]!);
    if (ROUGH.test(s.slice(0, at)) || not(s.slice(m.index + m[0].length))) continue;
    const n = Number(m[1]!.replace(/,/g, ""));
    if (n >= LEAST) return n;
  }
  return undefined;
}

interface Sentence {
  text: string;
  launched?: number;
  stopped?: number;
}

const figuresIn = (s: string): Omit<Sentence, "text"> => {
  if (OTHER_COUNT.test(s) || RUSSIAN_SIDE.test(s) || ON_ONE_PART.test(s)) return {};
  if (FROM_ONE_PART.test(s)) return {};
  const inOnePart = (rest: string) => IN_ONE_PART.test(rest);
  const both = OF_THE.exec(s);
  if (both && inOnePart(s.slice(both.index + both[0].length))) return {};
  if (both)
    return {
      stopped: Number(both[1]!.replace(/,/g, "")),
      launched: Number(both[2]!.replace(/,/g, "")),
    };
  const part = PART_OF.exec(s);
  const launched = part
    ? Number(part[2]!.replace(/,/g, ""))
    : figure(
        s,
        RUSSIA_ACTS.test(s) ? [...LAUNCHED, ATTACKED_WITH] : LAUNCHED,
        (rest) => inOnePart(rest) || THEN_DOWN.test(rest),
      );
  const stopped = part ? undefined : figure(s, STOPPED, inOnePart);
  // "neutralized 101 drones launched by Russian forces" and "80 drones used by" are one count.
  return {
    ...(launched !== undefined && launched !== stopped ? { launched } : {}),
    ...(stopped !== undefined ? { stopped } : {}),
  };
};

/** A sentence about the raid as a whole: a count of what was sent, stopped or hit. */
const RAID_TALK =
  /(?:launch|attack|shot down|suppress|neutrali|downed|intercept|involv|includ|using|struck|hits?|impacts?|выпущ|запущ|сбит|подавл|примен|попадан|випущ|збит)/iu;
const COUNTED = /\d{2,}|three|ballistic|баллистич|балістич/iu;

interface RaidTalk {
  night: string;
  /** Folded, to be looked for in an incident's quote. */
  text: string;
}

export interface ParsedRaidPost {
  reports: (RaidReport & { night: string })[];
  /** The sentences about a raid as a whole: what an incident quoting them is a piece of. */
  talk: RaidTalk[];
}

/** The longest post stored; the date patterns take a second on ten times that. */
const MAX_CHARS = 50_000;
const EVERY_DATE = new RegExp(DATE, "giu");

/** What one post says of the nights it reports. */
export function parseRaidPost(post: RaidPost): ParsedRaidPost {
  const text = post.text.slice(0, MAX_CHARS).replace(/\s+/g, " ").trim().replace(BYLINE, "");
  const posted = postedAt(post).slice(0, 10);
  const isOurs = AIR_FORCE.test(text) || (AN_AIR_FORCE.test(text) && /Ukrain/iu.test(text));
  if (!posted || !isOurs || !AGAINST_UKRAINE.test(text)) return { reports: [], talk: [] };
  const byNight = new Map<string, Sentence[]>();
  const talk: RaidTalk[] = [];
  let night: string | undefined;
  let claimed = false;
  for (const s of text.split(SENTENCE_END)) {
    const stated = nightOf(s, post.publishedAt, posted);
    if (RUSSIAN_CLAIM.test(s)) claimed = true;
    else if (NAMES_A_SIDE.test(s)) claimed = false;
    if (DAY_HOURS.test(s)) night = undefined;
    else if (stated) night = stated;
    else if (DAYTIME.test(s)) night = undefined;
    else if (night) {
      // "On 5 December they struck again": the sentences after it are of that day.
      const days = [...s.matchAll(EVERY_DATE)].flatMap(([d]) => {
        const day = resolveEventDate(d, post.publishedAt ?? posted);
        return day?.length === 10 ? [day] : [];
      });
      if (days.length && !days.some((d) => d === night || addDays(d, 1) === night))
        night = undefined;
    }
    // A review of older nights: the air force reports the night that has just been.
    if (!night || night > posted || night < addDays(posted, -3) || claimed) continue;
    if (RAID_TALK.test(s) && COUNTED.test(s) && !RUSSIAN_SIDE.test(s) && !OTHER_COUNT.test(s))
      talk.push({ night, text: foldName(s) });
    const found = figuresIn(s);
    if (found.launched === undefined && found.stopped === undefined) continue;
    byNight.set(night, [...(byNight.get(night) ?? []), { text: s, ...found }]);
  }
  const reports = [...byNight].flatMap(([of, sentences]) => {
    const l = sentences.find((s) => s.launched !== undefined);
    const d = sentences.find((s) => s.stopped !== undefined);
    const launched = l?.launched;
    const stopped = d?.stopped;
    if (launched !== undefined && stopped !== undefined && stopped > launched) return [];
    return [
      {
        night: of,
        postId: post.id,
        source: `${post.sourceName} · ${post.url}`,
        reportedOn: posted,
        ...(launched !== undefined ? { launched } : {}),
        ...(stopped !== undefined ? { stopped } : {}),
        quote: [...new Set([l?.text, d?.text].filter(Boolean))].join(" "),
      },
    ];
  });
  return { reports, talk: reports.length ? talk : [] };
}

/** The value most outlets give; of a tie the highest, since a count so far or of a part is lower. */
function agreed(reports: readonly RaidReport[], field: "launched" | "stopped"): number | undefined {
  const by = new Map<number, Set<string>>();
  for (const r of reports) {
    const v = r[field];
    if (v !== undefined) by.set(v, (by.get(v) ?? new Set()).add(outletKey(r.source) || r.source));
  }
  let best: number | undefined;
  for (const [v, outlets] of by)
    if (best === undefined || outlets.size - by.get(best)!.size > (v > best ? -1 : 0)) best = v;
  return best;
}

const LAUNCHED_FROM =
  /(?<!\p{L})(?:(?:launched|fired|flying|came) from|from (?:the )?(?:following )?directions?|from russia\S*|from (?:the )?(?:occupied )?$|з напрямк\p{L}*|с направлени\p{L}*)(?!\p{L})/giu;
const STRUCK =
  /(?<!\p{L})(?:struck|strik|hit|fell|attack|damag|влуч|ураз|уражен|пораз|поражен|удар|атак)\p{L}*/iu;

/** The sentence names these places as where the drones came from: "from the directions of Oryol". */
function launchedFrom(sentence: string, placeText: string): boolean {
  const first = foldName(placeText.split(/[^\p{L}'’]+/u).find((w) => /^\p{Lu}/u.test(w)) ?? "");
  const at = first ? sentence.indexOf(first.slice(0, 5)) : -1;
  if (at <= 0) return false;
  const before = sentence.slice(Math.max(0, at - 80), at);
  const from = [...before.matchAll(LAUNCHED_FROM)].at(-1);
  return !!from && !STRUCK.test(before.slice(from.index + from[0].length));
}

export interface Raids {
  /** Oldest first. A night nobody reported is not here. */
  nights: RaidNight[];
  /** The incident reports that are not a piece of a night's count. */
  rest: IncidentDraft[];
}

/**
 * The nights, and the drafts without their pieces. A draft is a piece when every quote it rests on
 * stands in a post's sentence about a night's raid, that night has a count, and it names no place of
 * its own: none, a country, or where the drones were launched. "Struck 12 facilities in the Odesa and
 * Mykolaiv regions" stays, though it cannot be drawn.
 */
export function raidsFrom(
  posts: readonly RaidPost[],
  drafts: readonly IncidentDraft[],
  placeOf: (d: IncidentDraft) => PlaceResult,
): Raids {
  const talk = new Map<string, RaidTalk[]>();
  const nights = new Map<string, RaidReport[]>();
  for (const p of [...posts].sort((a, b) => postedAt(a).localeCompare(postedAt(b)))) {
    const parsed = parseRaidPost(p);
    if (parsed.talk.length) talk.set(p.id, parsed.talk);
    for (const { night, ...r } of parsed.reports)
      nights.set(night, [...(nights.get(night) ?? []), r]);
  }
  const systems = new Map<string, Map<string, IncidentSystem>>();
  /** The night of each report, when all of them are pieces of one. */
  const pieceOf = (d: IncidentDraft): string[] | undefined => {
    if (d.kind !== "strike" && d.kind !== "shootdown") return undefined;
    const { place, unplaced } = placeOf(d);
    if (place) return undefined;
    const ofNights: string[] = [];
    for (const r of d.reports) {
      const quote = foldName(r.quote);
      const said = talk
        .get(r.postId ?? "")
        ?.find((t) => t.text.includes(quote) || quote.includes(t.text));
      if (!said || !nights.has(said.night)) return undefined;
      const elsewhere =
        unplaced !== "no_place" && unplaced !== "country_only" && unplaced !== "launch_site";
      if (elsewhere && !launchedFrom(said.text, d.placeText ?? "")) return undefined;
      ofNights.push(said.night);
    }
    return ofNights;
  };
  const rest = drafts.filter((d) => {
    const ofNights = pieceOf(d);
    if (!ofNights) return true;
    for (const night of ofNights) {
      const known = systems.get(night) ?? new Map<string, IncidentSystem>();
      for (const s of d.systems) known.set(s.id, { id: s.id, name: s.name });
      systems.set(night, known);
    }
    return false;
  });
  return {
    nights: [...nights]
      .map(([night, reports]) => {
        const launched = agreed(reports, "launched");
        const stopped = agreed(reports, "stopped");
        return {
          night,
          ...(launched !== undefined ? { launched } : {}),
          ...(stopped !== undefined && stopped <= (launched ?? stopped) ? { stopped } : {}),
          outlets: new Set(reports.map((r) => outletKey(r.source) || r.source)).size,
          reports,
          systems: [...(systems.get(night)?.values() ?? [])],
        };
      })
      .sort((a, b) => a.night.localeCompare(b.night)),
    rest,
  };
}
