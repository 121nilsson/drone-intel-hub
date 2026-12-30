import { countryCode } from "@/entities/normalization/country";
import { catalogNames } from "./catalog-names";
import { makerNames } from "./maker-site";
import { mentionsName, phoneticText } from "./name-key";
import { usableOrganisationName } from "./organisation-country";
import type { Drone } from "./types";

/**
 * Whether the post is about another system that only shares this one's name: FlyFocus's Striker
 * filed under XTEND's STRIKER. The sentence names "this system", so every identity path took such a
 * figure as its own; in the audit of 2026-12-28 that was 6 of the 13 wrong values among 150
 * confirmed.
 *
 * Four readings of the post:
 *  - it gives the name to a maker that is not this entry's, in one of a few closed wordings
 *    (`makerOf`), and names the entry's own maker nowhere;
 *  - it never has the name alone, only inside a longer one: a company's ("Ray Systems") or another
 *    system's ("Sea Chaparral");
 *  - it calls the name a drone everywhere, and the catalogue has found the entry to be none;
 *  - it calls the name a craft of another medium and never one of the entry's own (`calledCraft`):
 *    Saildrone's vessel Spectre filed under Kronos Aerospace's jet drone Spectre. Asked only where
 *    the entry has a maker and the post does not name it, and not of a counter-drone system, whose
 *    posts are full of the craft it is for. The pipeline asks a model before it files such a report
 *    on the entry (`otherMediumIn`). It held 14 of the 1,748 posts of 2026-12-30, all about
 *    another system; the wordings were written from those posts, so that is no measure of new ones.
 *
 * The wordings are closed because a company beside a name is as often its customer, its supplier or
 * what shot it down ("Rheinmetall's Skynex destroyed a Shahed"). A wording it does not know holds
 * nothing. The makers are those the catalogue holds. The entry's own is `manufacturer`, never its
 * linked organisations: the namesake's maker is linked there too, by the very post in question. Two
 * makers are taken for one where the catalogue says so somewhere else (`related`).
 *
 * Pure; it holds a figure as uncertain and never fails one. It cannot see a namesake whose maker the
 * post puts elsewhere, nor one of an entry without a maker. And where the entry's stored maker is
 * wrong it holds right figures: Iron Beam is stored as Elbit's, and a post on Rafael's is held.
 */

interface Word {
  /** As written, without a possessive ending. */
  word: string;
  possessive: boolean;
  /** Punctuation and spaces between the previous word and this one. */
  sep: string;
  from: number;
  to: number;
}

const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}&.'’-]*[\p{L}\p{N}])?/gu;

function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  let end = 0;
  for (const m of text.matchAll(WORD)) {
    const word = m[0].replace(/['’]s$/iu, "");
    const to = m.index + m[0].length;
    out.push({
      word,
      possessive: word !== m[0] || /^['’](?!\p{L})/u.test(text.slice(to, to + 2)),
      sep: text.slice(end, m.index),
      from: m.index,
      to,
    });
    end = to;
  }
  return out;
}

/** Nothing between two words that ends the phrase. A quote or a bracket may stand there. */
const joined = (sep: string) => !/[.;:!?,\n|•/–—]/u.test(sep);

/** Words of a company's name that say nothing of which company it is. */
const COMPANY_WORDS = new Set(
  (
    "systems system robotics aerospace industries industry industrial defence defense technologies technology " +
    "dynamics aviation group holding company corporation corp inc ltd llc gmbh limited international " +
    "solutions security labs laboratories research engineering design bureau aircraft helicopters " +
    "drones drone unmanned advanced autonomous the and of for joint stock part now formerly maritime " +
    "ukrainian russian iranian chinese american turkish german french british israeli polish " +
    "marine naval space electronics missiles missile weapons air general national united state plant " +
    "завод концерн корпорация корпорація компания компанія конструкторское конструкторське бюро кб " +
    "нпо ао ат оао зао ооо тов пао имени приладобудування приборостроения"
  )
    .split(" ")
    .map(phoneticText),
);

/**
 * "Sea" before a name makes another system of it ("Sea Chaparral"), unless it ends a name of its own:
 * "the Black Sea Neptune missiles", "First Sea Lord".
 */
const SEA = /^(?:Sea|SEA)$/u;
const BEFORE_SEA = /^(?:the|a|an|its|their|and|or|of|with|new|old|\S*\d\S*)$/iu;

/** Companies known under names that share no word: a translation, a new name, one design house. */
const ONE_COMPANY: readonly RegExp[] = [
  /wild hornets|дик(?:і|их|ие) шерш|дикие шершни/iu,
  /general cherry|генерал\p{L}* череш/iu,
  /yuzh(?:noye|mash)|p[iy]vd(?:enne|enmash)|південн\p{L}*|південмаш|южмаш|южн(?:ое|ый маш)/iu,
  /\bKBP\b|instrument design|кбп|кб точного машиностроения|приборостроения/iu,
  /swift beat|project eagle|perennial autonomy/iu,
];

/**
 * Names stored as makers that make nothing: a state, its forces and agencies, a marketplace, a
 * holding above most of a country's makers. And ordinary words that are also a company, which a
 * headline in capitals would name.
 */
const NO_MAKER =
  /(?<!\p{L})(?:army|armed|navy|naval forces|forces?|ministry|brigade|regiment|battalion|agency|command|cluster|university|academy|foundation|unnamed|undisclosed|unknown|private|підрозділ\p{L}*|бригад\p{L}*|міністерств\p{L}*|министерств\p{L}*|фонд\p{L}*)(?!\p{L})/iu;
const NOT_ONE = new Set(
  (
    "brave1 darpa devcom dga occar drdo dofa-tek rostec ростех ukroboronprom укроборонпром " +
    "spetstechnoexport csg ukrainian belarusian russian росси us ua eu nato aero arsenals shield " +
    "vector origin frontline systematic covenant pivotal blade owl edge project production"
  ).split(" "),
);

/** The words of a maker's name that tell it from others, folded across scripts. */
const tellingWords = (name: string): string[] =>
  name
    .split(/[^\p{L}\p{N}]+/u)
    // Counted as written: folding makes "WIY" two letters.
    .filter((w) => w.length >= 2)
    // "Кронштадт" is Kronstadt.
    .map((w) => phoneticText(w).replace(/sht/g, "st"))
    .filter((w) => w && !COMPANY_WORDS.has(w));

const lettersOf = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const isMakersName = (name: string): boolean =>
  usableOrganisationName(name) &&
  !NO_MAKER.test(name) &&
  !NOT_ONE.has(name.toLowerCase()) &&
  // "Ukrainian Defense Industry" is no company, and nothing tells another maker from it.
  tellingWords(name).length > 0 &&
  // Some entries hold the country in the maker's place.
  !/^[A-Z]{2}$/.test(countryCode(name));

/** A maker's name read once for the comparisons below. */
interface Maker {
  name: string;
  words: ReadonlySet<string>;
  /** Folded without spaces, and the letters as written. */
  folded: string;
  letters: string;
  initials: string;
  /** Its places in `ONE_COMPANY`. */
  known: readonly number[];
}

const makerNamed = (name: string): Maker => ({
  name,
  words: new Set(tellingWords(name)),
  folded: phoneticText(name).replace(/ /g, ""),
  letters: lettersOf(name),
  initials: (name.match(/(?<!\p{L})\p{Lu}/gu) ?? []).join("").toLowerCase(),
  known: ONE_COMPANY.flatMap((re, i) => (re.test(name) ? [i] : [])),
});

/** One company under two names, by the names: a shared word, one the other's initials, or known. */
function alike(a: Maker, b: Maker): boolean {
  for (const w of a.words) if (b.words.has(w)) return true;
  if (a.known.some((k) => b.known.includes(k))) return true;
  // "Fire Point" and "FirePoint", "Atlant Aero" and "АтлантАэро".
  if (
    a.folded.length >= 4 &&
    b.folded.length >= 4 &&
    (a.folded.includes(b.folded) || b.folded.includes(a.folded))
  )
    return true;
  const short = (s: Maker, long: Maker) => s.letters.length >= 3 && s.letters === long.initials;
  return short(a, b) || short(b, a);
}

const makersOf = (d: Drone): string[] =>
  (d.manufacturer ?? "").split(/;|\s\/\s/).map((n) => n.trim());

const linkedMakers = (d: Drone): string[] =>
  (d.organizationLinks ?? [])
    .filter((l) => l.role === "manufacturer" || l.role === "developer")
    .map((l) => l.name);

interface Makers {
  /** The folded first word of a maker's name form to the forms that start with it. */
  byFirst: Map<string, { words: string[]; maker: string }[]>;
  /** Every entry's makers, stored and linked, by entry. */
  sets: { id: string; makers: Maker[] }[];
  /** Answers of `related`: a post can put one maker beside one name any number of times. */
  related: Map<string, boolean>;
}

const makersCache = new WeakMap<readonly Drone[], Makers>();

function makersIn(catalog: readonly Drone[]): Makers {
  const hit = makersCache.get(catalog);
  if (hit) return hit;
  const systems = new Set(catalog.flatMap((d) => catalogNames(d).map(phoneticText)));
  const byFirst: Makers["byFirst"] = new Map();
  const seen = new Set<string>();
  const sets: Makers["sets"] = [];
  const read = new Map<string, Maker>();
  const readOnce = (name: string) => {
    let maker = read.get(name);
    if (!maker) read.set(name, (maker = makerNamed(name)));
    return maker;
  };
  for (const d of catalog) {
    const names = [...new Set([...makersOf(d), ...linkedMakers(d)])].filter(isMakersName);
    sets.push({ id: d.id, makers: names.map(readOnce) });
    for (const maker of names)
      for (const form of makerNames(maker)) {
        const words = phoneticText(form).split(" ").filter(Boolean);
        const key = words.join(" ");
        // A maker named like a system ("Vector") says nothing when it stands beside another name.
        if (key.replace(/ /g, "").length < 3 || seen.has(key) || systems.has(key)) continue;
        if (!isMakersName(form) || words.every((w) => COMPANY_WORDS.has(w))) continue;
        seen.add(key);
        const same = byFirst.get(words[0]!) ?? [];
        same.push({ words, maker });
        byFirst.set(words[0]!, same);
      }
  }
  for (const forms of byFirst.values()) forms.sort((a, b) => b.words.length - a.words.length);
  const out: Makers = { byFirst, sets, related: new Map() };
  makersCache.set(catalog, out);
  return out;
}

/** No maker's name is longer than this many folded words. */
const LONGEST = 6;

/** The maker whose name starts at word `i`, and the word after it. */
function makerAt(words: readonly Word[], i: number, makers: Makers) {
  const first = words[i];
  if (!first || !/^[\p{Lu}\p{N}]/u.test(first.word) || first.word.length > 60) return undefined;
  const folded: string[] = [];
  /** How many folded words each word gave: a hyphenated one gives several ("Almaz-Antey"). */
  const upTo: number[] = [];
  for (let k = i; k < words.length && folded.length < LONGEST; k++) {
    if (k > i && (!joined(words[k]!.sep) || words[k]!.word.length > 60)) break;
    folded.push(...phoneticText(words[k]!.word).split(" "));
    upTo.push(folded.length);
  }
  for (const { words: form, maker } of makers.byFirst.get(folded[0] ?? "") ?? []) {
    if (!form.every((w, k) => folded[k] === w)) continue;
    const last = upTo.findIndex((n) => n >= form.length);
    if (last >= 0) return { maker, next: i + last + 1 };
  }
  return undefined;
}

/** Whether the catalogue takes the two for one maker, or for partners, apart from entry `self`. */
function related(ownName: string, otherName: string, self: string, makers: Makers): boolean {
  const key = `${self}|${ownName}|${otherName}`;
  const hit = makers.related.get(key);
  if (hit !== undefined) return hit;
  const [a, b] = [makerNamed(ownName), makerNamed(otherName)];
  const answer =
    alike(a, b) ||
    makers.sets.some(({ id, makers: named }) => {
      const likeA = named.filter((n) => alike(n, a));
      if (!likeA.length) return false;
      // One name that holds both is a statement about the companies: "Raytheon (now part of RTX)".
      if (likeA.some((n) => alike(n, b))) return true;
      // Two makers of another system: Lockheed Martin and Raytheon of the Javelin.
      return id !== self && named.some((n) => alike(n, b));
    });
  makers.related.set(key, answer);
  return answer;
}

/**
 * Where the entry's names stand in the text, as word spans. Only as a name is written: the match
 * ignores case, and "Boeing's delivery centre" is not about Sentry.
 */
function placesOf(words: readonly Word[], text: string, names: readonly string[]) {
  const out: { from: number; to: number }[] = [];
  const folded = words.map((w) => phoneticText(w.word));
  for (const name of names) {
    const parts = phoneticText(name).split(" ");
    const longest = parts.length;
    // A case ending changes how a word ends, never how it starts.
    const start = parts[0]!.slice(0, 3);
    for (let i = 0; i < words.length; i++)
      for (
        let n = folded[i]!.startsWith(start) ? 1 : longest + 1;
        n <= longest && i + n <= words.length;
        n++
      ) {
        if (n > 1 && !joined(words[i + n - 1]!.sep)) break;
        if (!/^[\p{Lu}\p{N}]/u.test(words[i]!.word)) break;
        if (!mentionsName(text.slice(words[i]!.from, words[i + n - 1]!.to), name)) continue;
        out.push({ from: i, to: i + n });
        break;
      }
  }
  return out;
}

const MADE =
  "built|developed|designed|made|produced|manufactured|created|unveiled|presented|introduced|" +
  "створен\\p{L}*|розроблен\\p{L}*|виготовлен\\p{L}*|представлен\\p{L}*|" +
  "создан\\p{L}*|разработан\\p{L}*|произвед[её]н\\p{L}*";
/** "Developed by": what is said of the thing made. */
const MADE_WORD = new RegExp(`^(?:${MADE})$`, "iu");
/** What a maker does to a thing of its own. */
const MAKES = new RegExp(
  `^(?:${MADE}|builds?|develops?|designs?|makes?|produces?|manufactures?|unveils?|presents?|` +
    "introduces?|створи\\p{L}*|розроби\\p{L}*|представи\\p{L}*|разработал\\p{L}*|создал\\p{L}*)$",
  "iu",
);
/** The same, and what it may also do to a customer's: only told apart by "its" after it. */
const SHOWS =
  /^(?:deliver(?:s|ed)|commission(?:s|ed)|demonstrate[sd]|show(?:s|ed|cased|cases)|says?|said|tests?|tested|offers?|offered|sells?|sold|launche[sd]|markets?|показа\p{L}*|випробува\p{L}*|испыта\p{L}*)$/iu;
const AUXILIARY =
  /^(?:will|has|have|had|is|was|are|were|also|now|been|буде|вже|було|будет|уже|был)$/iu;
/** "Its Striker": the name belongs to the company the sentence speaks of. */
const OWNERS = /^(?:its|свій|свою|свого|своєї|свой|своего|своей)$/iu;
const ITS = /^(?:its|a|an|the|new|own|свій|свою|новий|нову|свой|новый|новую)$/iu;
/** A company after one of these is somebody the sentence's subject deals with. */
const PREPOSITION =
  /^(?:with|from|by|for|to|of|and|at|on|against|via|under|з|із|від|для|до|та|і|с|со|от|и|у|в)$/iu;
/** What a system may be called between its maker and its name, or after it. */
const KIND =
  /^(?:drones?|uavs?|uas|usvs?|uuvs?|ugvs?|missiles?|munitions?|rockets?|interceptors?|aircraft|systems?|turrets?|radars?|effectors?|lasers?|vehicles?|vessels?|loitering|strike|attack|cruise|ballistic|cargo|combat|counter-drone|autonomous|unmanned|uncrewed|remote|electric|дрон\p{L}*|бпла|безпілотник\p{L}*|беспилотник\p{L}*|ракет[аиыу]|перехоплювач\p{L}{0,2}|перехватчик\p{L}{0,2}|комплекс\p{L}{0,2})$/iu;
const BY = /^(?:by|from|від|от)$/iu;
/** In Ukrainian and Russian the maker follows in the genitive: "SPYS компанії Quantum WIY". */
const OF_COMPANY =
  /^(?:компанії|компании|фірми|фирмы|виробництва|производства|розробки|разработки)$/iu;
const COMPANY_NOUN =
  /^(?:the|company|firm|startup|manufacturer|maker|компанії|компании|фірми|фирмы|виробника|производителя|\p{L}+(?:ian|ish|ese|ican|ської|ской))$/iu;

/** Nothing here ends the sentence; a comma or a dash may stand in it. */
const sameSentence = (sep: string) => !/[.;:!?\n|•]/u.test(sep);

/** How far back "its" may look for the company it means. */
const ITS_REACH = 25;

/**
 * The maker the text gives the name at `place` to:
 *  - "Leonardo Lionfish", "Diehl Defence's new RAAVEN", "Vantor built its Raptor";
 *  - "CiS, a leading developer of drones, has delivered its ORKA": the company nearest before "its",
 *    where it is the one doing it and the verb just before "its" is of making or showing;
 *  - "Striker від компанії FlyFocus", "the Filin missile, developed by NPO Molniya".
 */
function makerOf(
  words: readonly Word[],
  place: { from: number; to: number },
  makers: Makers,
): string | undefined {
  const phrase = (from: number, to: number) =>
    words.slice(from + 1, to + 1).every((w) => joined(w.sep));
  for (let i = place.from - 1; i >= Math.max(0, place.from - 7); i--) {
    if (!joined(words[i + 1]!.sep)) break;
    const found = makerAt(words, i, makers);
    if (!found || found.next > place.from) continue;
    // "Anduril's YFQ-44A Fury": a designation may stand before the name it goes with.
    const designated = place.from > found.next && /\d/.test(words[place.from - 1]!.word);
    const between = words.slice(found.next, designated ? place.from - 1 : place.from);
    if (!between.length) return found.maker;
    if (
      words[found.next - 1]!.possessive &&
      between.every((w) => ITS.test(w.word) || KIND.test(w.word))
    )
      return found.maker;
    const verb = between.findIndex((w) => !AUXILIARY.test(w.word));
    if (
      verb >= 0 &&
      MAKES.test(between[verb]!.word) &&
      between.slice(verb + 1).every((w) => ITS.test(w.word) || KIND.test(w.word))
    )
      return found.maker;
  }

  const its = [place.from - 1, place.from - 2].find(
    (k) => k > 1 && OWNERS.test(words[k]!.word) && phrase(k, place.from),
  );
  const does = its !== undefined && words[its - 1]!.word;
  if (its !== undefined && does && (MAKES.test(does) || SHOWS.test(does)))
    for (let i = its - 2; i >= Math.max(0, its - ITS_REACH); i--) {
      if (!sameSentence(words[i + 1]!.sep)) break;
      const found = makerAt(words, i, makers);
      if (!found || found.next > its) continue;
      const dealtWith = i > 0 && joined(words[i]!.sep) && PREPOSITION.test(words[i - 1]!.word);
      return dealtWith ? undefined : found.maker;
    }

  let i = place.to;
  const inPhrase = () => !!words[i] && joined(words[i]!.sep.replace(",", ""));
  while (i < place.to + 2 && inPhrase() && KIND.test(words[i]!.word)) i++;
  while (i < place.to + 4 && inPhrase() && AUXILIARY.test(words[i]!.word)) i++;
  // "The Striker was from FlyFocus" is not said; "was developed by" is.
  if (inPhrase() && MADE_WORD.test(words[i]!.word)) i++;
  if (!inPhrase() || !(BY.test(words[i]!.word) || OF_COMPANY.test(words[i]!.word)))
    return undefined;
  for (let n = 0; n < 4 && words[++i] && joined(words[i]!.sep); n++) {
    const found = makerAt(words, i, makers);
    if (found) return found.maker;
    if (!COMPANY_NOUN.test(words[i]!.word)) return undefined;
  }
  return undefined;
}

/**
 * Whether the words have a maker by the telling part of its name: "XTEND" for XTEND AI Robotics,
 * Inc.; not the word that is the system's name, as in Taurus Systems.
 */
function inShort(
  words: readonly Word[],
  makers: readonly string[],
  systemNames: readonly string[],
): boolean {
  const called = new Set(systemNames.flatMap((n) => phoneticText(n).split(" ")));
  const short = new Set(
    makers.flatMap(tellingWords).filter((w) => w.length >= 3 && !called.has(w)),
  );
  return words.some(
    (w) =>
      /^\p{Lu}/u.test(w.word) &&
      phoneticText(w.word)
        .replace(/sht/g, "st")
        .split(" ")
        .some((f) => short.has(f)),
  );
}

/** Whether an entry's stored maker is a company a post could name. */
export const hasNamedMaker = (d: Drone): boolean => makersOf(d).some(isMakersName);

/** Whether the post has the maker stored on an entry by its whole name. */
export const spellsMakerOf = (self: Drone, text: string): boolean =>
  makersOf(self)
    .filter(isMakersName)
    .flatMap(makerNames)
    .some((n) => mentionsName(text, n));

/** The same, or by the telling part alone: "Fire" for Fire Point, so only ever a reason to keep. */
export const namesMakerOf = (self: Drone, text: string): boolean =>
  spellsMakerOf(self, text) ||
  inShort(wordsOf(text), makersOf(self).filter(isMakersName), catalogNames(self));

/** "Shahed interceptors", "against Shahed drones": the name is what somebody's product stops. */
const STOPS_IT = /^(?:interceptors?|killers?|hunters?|defen[cs]es?|protection)$/iu;
const AGAINST = /^(?:against|anti|counter|проти|против|перехоплювач\p{L}*|перехватчик\p{L}*)$/iu;
const asTarget = (words: readonly Word[], p: { from: number; to: number }) =>
  (!!words[p.to] && joined(words[p.to]!.sep) && STOPS_IT.test(words[p.to]!.word)) ||
  (p.from > 0 && joined(words[p.from]!.sep) && AGAINST.test(words[p.from - 1]!.word));

/** Directly before the name, over a designation at most: "безпілотника FP-985 Taurus". */
const DRONE = /^(?:drones?|uavs?|безпілотник\p{L}*|беспилотник\p{L}*|бпла|дрон\p{L}*)$/iu;

interface Namesake {
  why: string;
  /** Read from the medium the post puts the name in. */
  otherMedium?: true;
}

function read(self: Drone, text: string, catalog: readonly Drone[]): Namesake | undefined {
  const names = catalogNames(self);
  if (!names.some((n) => mentionsName(text, n))) return undefined;
  const words = wordsOf(text);
  const places = placesOf(words, text, names);
  if (!places.length) return undefined;
  const makers = makersIn(catalog);
  const own = makersOf(self).filter(isMakersName);

  // The entry's own maker in the post: then the name is this entry's, whoever else it stands beside.
  const spelled = makersOf(self).filter(Boolean).flatMap(makerNames);
  if (spelled.some((n) => mentionsName(text, n))) return undefined;
  if (inShort(words, own, names)) return undefined;

  const said = (p: { from: number; to: number }) =>
    text.slice(words[p.from]!.from, words[p.to - 1]!.to);
  // The company must be one the catalogue holds: a headline writes "Two Pantsir Systems" too.
  const company = (p: { from: number; to: number }) => {
    const found = makerAt(words, p.from, makers);
    return found && found.next > p.to ? found.maker : undefined;
  };
  const inOther = ({ from }: { from: number }) =>
    from > 0 &&
    joined(words[from]!.sep) &&
    SEA.test(words[from - 1]!.word) &&
    (from === 1 || !joined(words[from - 1]!.sep) || BEFORE_SEA.test(words[from - 2]!.word));
  if (places.every((p) => company(p) || inOther(p))) {
    const p = places[0]!;
    const by = company(p);
    return {
      why: by
        ? `the post has the name only in that of a company, ${by}`
        : `the post is about ${said({ from: p.from - 1, to: p.to })}, another system`,
    };
  }

  // An entry the catalogue has found to be no drone, and a post that calls its name one throughout.
  if (self.scope === "other") {
    const calledDrone = ({ from }: { from: number }) => {
      const over = from > 1 && /\d/.test(words[from - 1]!.word) ? from - 2 : from - 1;
      return (
        over >= 0 &&
        DRONE.test(words[over]!.word) &&
        words.slice(over + 1, from + 1).every((w) => joined(w.sep))
      );
    };
    if (places.every(calledDrone))
      return { why: `the post calls ${said(places[0]!)} a drone, and this entry is not one` };
  }

  if (!own.length) return undefined;
  for (const p of places) {
    // A designation is not shared by chance: "Anduril UK's AH-64E" is Boeing's.
    if (/\d/.test(said(p))) continue;
    if (self.scope !== "counter_uas" && asTarget(words, p)) continue;
    const maker = makerOf(words, p, makers);
    if (maker && !own.some((o) => related(o, maker, self.id, makers)))
      return { why: `the post is about ${maker}'s ${said(p)}, and this entry is ${own[0]}'s` };
  }

  if (CRAFT[self.domain] && self.scope !== "counter_uas") {
    const media = places.map((p) => calledCraft(words, p));
    const at = media.findIndex((m) => m && m !== self.domain);
    if (at >= 0 && !places.some((p) => besideCraft(words, p, self.domain)))
      return {
        why: `the post calls ${said(places[at]!)} a craft ${WHERE[media[at]!]}, and this entry is ${own[0]}'s, ${WHERE[self.domain]}`,
        otherMedium: true,
      };
  }
  return undefined;
}

/** What a craft of each medium is called. A bare "drone" is any of them, and says nothing. */
const CRAFT: Partial<Record<Drone["domain"], RegExp>> = {
  Sea: /^(?:vessels?|ships?|boats?|usvs?|uuvs?|катер\p{L}{0,3}|судн\p{L}{1,3}|корабл\p{L}{1,3}|корабель|бек|мбэк)$/iu,
  Air: /^(?:aircraft|airplanes?|uavs?|quadcopters?|helicopters?|multicopters?|бпла|літак\p{L}{0,3}|самол[её]т\p{L}{0,3}|квадрокоптер\p{L}{0,3}|вертол[её]т\p{L}{0,3}|гелікоптер\p{L}{0,3})$/iu,
  Land: /^(?:ugvs?|tanks?|нрк|нртк)$/iu,
};
const MEDIA = Object.keys(CRAFT) as Drone["domain"][];
const WHERE: Partial<Record<Drone["domain"], string>> = {
  Sea: "at sea",
  Air: "in the air",
  Land: "on land",
};
const CALLED = /^(?:called|named|dubbed|designated)$/iu;
/** What may stand between a name and the craft it is: "Spectre medium USV". */
const CRAFT_ADJECTIVE =
  /^(?:new|first|latest|largest|biggest|smallest|fully|medium|large|small|light|heavy|fast|unmanned|uncrewed|autonomous|surface|underwater|combat|strike|naval|\S*\d\S*)$/iu;
/** What a craft beside the name is the target of: "counter UAV Skyranger", "протидії БПЛА VAMPIRE". */
const OBJECT_OF =
  /^(?:counter|anti|against|versus|detect\p{L}*|defen[cs]e|hunt\p{L}*|intercept\p{L}*|jam\p{L}*|kill\p{L}*|destroy\p{L}*|track\p{L}*|проти\p{L}*|против\p{L}*|боротьб\p{L}*|борьб\p{L}*|вияв\p{L}*|обнаруж\p{L}*|перехоп\p{L}*|перехват\p{L}*|знищ\p{L}*|уничтож\p{L}*|збит\p{L}*|сбит\p{L}*|захист\p{L}*|защит\p{L}*|рэб|реб|рлс)$/iu;
/** "A drone launched from the vessel, called X": the craft is where it was, not what it is. */
const WHERE_IT_WAS =
  /^(?:from|by|against|on|onto|aboard|at|to|toward|towards|for|near|with|into|off|over|under)$/iu;
/** What follows a craft the name is: not another noun, as in "V-BAT ship trials". */
const AFTER_CRAFT =
  /^(?:is|are|was|were|has|have|had|can|could|will|would|for|with|in|on|at|of|that|which|to|from|by|as|the|during|designed|built|developed|made|capable|intended|і|й|та|и|в|у|на|для|з|с|що|который|який)$/iu;

const craftIn = (word: string | undefined) =>
  word ? MEDIA.find((m) => CRAFT[m]!.test(word)) : undefined;

/**
 * The craft the text says the name at the place is, in a few closed wordings: "a vessel called
 * Spectre", "the new vessel, called Spectre", "БПЛА Protector", "Spectre medium USV", "Spectre is a
 * 52-metre vessel", "Spectre, a 52-metre vessel". A craft word beside a name is as often what the system is launched from or
 * fired at, or the verb ("Shrike ships with"), so each wording ends where that could be meant.
 */
function calledCraft(
  words: readonly Word[],
  { from, to }: { from: number; to: number },
): Drone["domain"] | undefined {
  const beside = (i: number) => !!words[i] && joined(words[i]!.sep);
  /** The craft at `i`, unless a word of its phrase before it says it is something else's. */
  const craftBefore = (i: number, other: RegExp, reach: number) => {
    const craft = i >= 0 && !/^ships$/iu.test(words[i]!.word) ? craftIn(words[i]!.word) : undefined;
    if (!craft || /[-\u2010\u2011]/u.test(words[i]!.sep)) return undefined;
    for (let k = i; k > i - reach && k > 0 && beside(k); k--)
      if (other.test(words[k - 1]!.word)) return undefined;
    return craft;
  };
  /** The craft at `i`, unless it only describes the noun after it. */
  const craftAfter = (i: number) => {
    const craft = beside(i) ? craftIn(words[i]!.word) : undefined;
    if (!craft) return undefined;
    const next = beside(i + 1) ? words[i + 1]!.word : undefined;
    if (/^ships$/iu.test(words[i]!.word))
      return next && /^(?:of|are|were)$/iu.test(next) ? craft : undefined;
    return !next || AFTER_CRAFT.test(next) ? craft : undefined;
  };

  if (from > 0 && beside(from)) {
    const before = craftBefore(from - 1, OBJECT_OF, 3);
    if (before) return before;
    if (CALLED.test(words[from - 1]!.word) && sameSentence(words[from - 1]!.sep)) {
      const auxiliary = from > 1 && AUXILIARY.test(words[from - 2]!.word);
      const at = auxiliary ? from - 3 : from - 2;
      const called = craftBefore(at, OBJECT_OF, 3) && craftBefore(at, WHERE_IT_WAS, 6);
      if (called) return called;
    }
  }
  let i = to;
  if (beside(i) && /^(?:is|was)$/iu.test(words[i]!.word)) {
    if (!beside(i + 1) || !/^(?:a|an|the)$/iu.test(words[i + 1]!.word)) return undefined;
    i += 2;
  }
  // "Spectre, a 52-metre vessel", but not a list: "a vessel, Spectre, a tank".
  const apposed =
    i === to &&
    /^["”»’')]*,\s+$/u.test(words[i]?.sep ?? "") &&
    /^(?:a|an|the)$/iu.test(words[i]!.word);
  if (apposed) i++;
  const first = i;
  while (i < first + 5 && beside(i) && CRAFT_ADJECTIVE.test(words[i]!.word)) i++;
  return apposed && i === first ? undefined : craftAfter(i);
}

/** Whether a craft of the medium stands near the name in its sentence: enough to doubt no longer. */
function besideCraft(
  words: readonly Word[],
  { from, to }: { from: number; to: number },
  medium: Drone["domain"],
): boolean {
  for (let i = Math.max(0, from - 3); i < Math.min(words.length, to + 6); i++)
    if (
      (i < from || i >= to) &&
      craftIn(words[i]!.word) === medium &&
      words.slice(Math.min(i, from) + 1, Math.max(i, to - 1) + 1).every((w) => sameSentence(w.sep))
    )
      return true;
  return false;
}

/** Per catalogue, post and entry: every claim a post gave an entry asks the same. */
const cache = new WeakMap<readonly Drone[], Map<string, Map<string, Namesake | undefined>>>();
const MAX_POSTS = 500;

function readOnce(self: Drone, text: string, catalog: readonly Drone[]): Namesake | undefined {
  let posts = cache.get(catalog);
  if (!posts) cache.set(catalog, (posts = new Map()));
  let byEntry = posts.get(text);
  if (!byEntry) {
    if (posts.size >= MAX_POSTS) posts.clear();
    posts.set(text, (byEntry = new Map()));
  }
  if (byEntry.has(self.id)) return byEntry.get(self.id);
  const found = read(self, text, catalog);
  byEntry.set(self.id, found);
  return found;
}

/** Why the post is about a namesake of `self`, or undefined. `text` is the post as written. */
export const namesakeIn = (
  self: Drone,
  text: string,
  catalog: readonly Drone[],
): string | undefined => readOnce(self, text, catalog)?.why;

/**
 * The same, only where the post calls the name a craft of another medium: the reading a report waits
 * on before it is filed. It is wrong where the entry's stored medium is (an aircraft stored as Sea).
 */
export function otherMediumIn(
  self: Drone,
  text: string,
  catalog: readonly Drone[],
): string | undefined {
  const found = readOnce(self, text, catalog);
  return found?.otherMedium ? found.why : undefined;
}
