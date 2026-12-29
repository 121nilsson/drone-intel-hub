import { catalogNames } from "@/entities/drone/catalog-names";
import type { Drone } from "@/entities/drone/types";
import { fold, rawSentencesOf } from "@/entities/drone/verification-evidence";
import { organisationNames, withoutLegalForm } from "./organisations";
import { namesAny, type NamesSystem } from "./quote";

/**
 * Which sentence of a post says who makes a system, for links stored before readings gave a quote.
 *
 * Naming both is not enough: "Raytheon, the prime contractor for the PAC-2 GEM-T, and Lockheed
 * Martin" names Lockheed Martin and the PAC-2. The words between the two names must be one of a few
 * closed wordings: "Raytheon's SPY-6", "Boeing C-17", "Saab has introduced the CB90", "CB90 made by
 * Saab", "Slavic від компанії Vyriy", "a Leidos-built Seahawk". A sentence in another wording is
 * left alone, however clear it is to a reader. Pure, and no model.
 *
 * "Raytheon makes the F-16 radar" and "a Leidos-built Seahawk MUSV" call the name something the
 * system is not; "Saab's Giraffe 1X radar" calls it what it is. Which of the two it is, is asked of
 * the entry (`otherSort`).
 *
 * What it cannot see: a system of the same name that the sentence does not call anything, and a
 * denial or a part in words not listed here.
 */

/** Longest sentence taken: a longer one is a list or a table. */
const MAX_SENTENCE = 400;
/** Most characters between the two names. */
const MAX_GAP = 140;

const words = (s: string) => new Set(s.split(/\s+/));

const MAKES = words(
  "develop develops developed developing make makes made making manufacture manufactures manufactured " +
    "manufacturing produce produces produced producing build builds built building design designs " +
    "designed designing create creates created creating engineered",
);
/** What a maker does with its own product, and hardly anybody else. */
const SHOWS = words(
  "unveil unveils unveiled unveiling presents presented launches launched introduces introduced " +
    "reveals revealed showcases showcased debuts debuted",
);
const MAKES_CYRILLIC =
  /^(?:(?:раз|роз)роб(?:ил|ля)\p{L}*|разработал\p{L}*|разрабатыва\p{L}*|произв[её]л\p{L}*|производ(?:ит|ят)|изготов(?:ил|ля)\p{L}*|созда(?:л|ла|ли|ёт|ет)|виробля\p{L}*|виготов(?:ил|ля)\p{L}*|створи(?:л\p{L}*|в)|представи(?:л\p{L}*|в)|презентува\p{L}*|презентова\p{L}*)$/u;
const MAKER_OF =
  /^(?:producer|maker|manufacturer|developer|builder|designer|(?:виробник|розробник|производител|разработчик)\p{L}*)$/u;
/** "виробництва L3Harris", "від компанії MAC HUB": in the case that says whose it is. */
const OF_MAKER = words(
  "производства виробництва разработки розробки разработка розробка от від компании компанії фирмы " +
    "фірми концерна концерну завода заводу",
);
const PARTICIPLE = words("developed made manufactured produced built designed created engineered");

/** "Saab never built", "hasn't developed", "denied making", "could build": it is not said to be so. */
const NOT_SAID =
  /^(?:not|never|no|nor|neither|nobody|none|cannot|\p{L}+n’t|den(?:y|ies|ied|ying)|stop\p{L}*|ceas\p{L}*|fail\p{L}*|refus\p{L}*|cancel\p{L}*|abandon\p{L}*|allegedly|could|would|may|might|should|не|ні|ни|нет|немає|ніколи|никогда|запереч\p{L}*|отриц\p{L}*|опроверг\p{L}*|відмов\p{L}*|отказ\p{L}*|припин\p{L}*|прекрат\p{L}*)$/u;
/** Something made for a system, or to rival it, whose maker need not be the system's. */
const OTHER_THING =
  /^(?:parts|spares?|pods?|components?|engines?|motors?|warheads?|fuselages?|wings?|helmets?|airframes?|seekers?|cop(?:y|ies)|clones?|replicas?|rivals?|competitors?|replacements?|successors?|alternatives?|analogues?|killers?|targets?|simulators?|двигун\p{L}*|двигател\p{L}*|детал\p{L}*|запчаст\p{L}*|комплектующ\p{L}*|комплектуюч\p{L}*|фюзеляж\p{L}*|боеголов\p{L}*|боєголов\p{L}*|копи[яиюей]\p{L}*|копі\p{L}*|аналог\p{L}*)$/u;

/**
 * Words that put something between the maker and the system: another clause, another object, or
 * someone who only used it, bought it or shot it down.
 */
const BREAKS =
  /^(?:and|or|with|without|for|to|against|than|like|over|into|onto|on|in|at|as|is|are|was|were|has|have|had|that|which|who|it|based|similar|says?|said|announcement|statement|report|pass\p{L}*|spokes\p{L}*|partners?|customers?|rivals?|competitors?|subsidiary|supplier|contract|ceo|chief|president|saw|sees|took|takes|unlike|replac\p{L}*|integrat\p{L}*|destroy\p{L}*|shot|down\p{L}*|bought|buy\p{L}*|order\p{L}*|us(?:es|ed|ing)|operat\p{L}*|test\p{L}*|intercept\p{L}*|complement\p{L}*|і|й|та|и|або|или|з|із|с|со|для|до|проти|против|на|в|у|во|що|что|як|як(?:ий|а|е|у|і)|котор\p{L}*|его|його|их|їх|знищ\p{L}*|уничтож\p{L}*|збит\p{L}*|сбит\p{L}*|замін\p{L}*|замен\p{L}*)$/u;
/** "Kalashnikov Concern announced the start of trials for its Krona": whose the system is. */
const ITS = words("its their own свій свою своє свої своего своей свои свой");
/** Between a maker and its verb: "has unveiled", "is developing", "which builds", "also makes". */
const HELPS = words("has have is was are had which who also recently now that been jointly");
/** Between a system and "made by": "was developed by", "were jointly built by". */
const BEFORE_BY = words("is are was were been being has have which that and jointly also");

const APOSTROPHE = /&(?:#8217|#x27|#39|rsquo|apos);|['`ʼ]/gi;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}.&'’/+-]*/gu;
/** A stop or a new line ends the statement; "U.S." and "2.0" do not. */
const STOPS = /[;:!?\n|•–—]|\.(?=\s|$)/u;

const literal = (name: string) =>
  name
    .split(/[\s\-‑–]+/)
    .filter(Boolean)
    .map((w) => w.replace(APOSTROPHE, "’").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\s\\-‑–]*");

/**
 * Finds names where they stand by themselves; a Cyrillic one may be inflected. One pattern a name:
 * a name inside a longer one is found too.
 */
const finders = (names: readonly string[]): RegExp[] =>
  [...new Set(names.map((n) => n.trim()))]
    .filter((n) => n.length > 1)
    .map((n) => {
      const inflected = /\p{Script=Cyrillic}$/u.test(n) ? "\\p{L}{0,3}" : "";
      return new RegExp(`(?<![\\p{L}\\p{N}])${literal(n)}${inflected}(?![\\p{L}\\p{N}])`, "giu");
    });

/** What a system can be called right after its name, each sort in the languages of our posts. */
const SORTS: readonly RegExp[] = [
  "radars?|рлс|радар\\p{L}*|радіолокаційн\\p{L}*|радиолокационн\\p{L}*",
  "lasers?|лазер\\p{L}*",
  // "Aircraft" is a helicopter too.
  "helicopters?|choppers?|aircraft|вертол\\p{L}*|гелікоптер\\p{L}*",
  "m?usvs?|uuvs?|xluuvs?|boats?|ships?|vessels?|corvettes?|frigates?|submarines?|катер\\p{L}*|кораб\\p{L}*|корвет\\p{L}*|фрегат\\p{L}*",
  "ugvs?|tanks?|trucks?|howitzers?|танк\\p{L}*|гаубиц\\p{L}*",
  "fighters?|bombers?|jets?|aircraft|airplanes?|planes?|винищувач\\p{L}*|истребител\\p{L}*|літак\\p{L}*|самол[её]т\\p{L}*|безпілотник\\p{L}*|беспилотник\\p{L}*",
  "satellites?|спутник\\p{L}*|супутник\\p{L}*",
  "jammers?|sonars?|turrets?|cameras?|pods?",
].map((words) => new RegExp(`^(?:${words})$`, "u"));

/**
 * Whether a sentence calls the system, by the word or two after its name, a sort of thing it is not:
 * "F-16 radar", where the entry has "F-16 multirole fighters" and no radar by that name. Only when
 * the entry calls the system another sort beside its name; most entries say too little to go by.
 */
function otherSort(system: Drone, systems: readonly RegExp[]): (after: string) => boolean {
  const sortsIn = (ws: readonly string[]) => SORTS.filter((r) => ws.some((w) => r.test(w)));
  let own: readonly RegExp[] | undefined;
  return (after) => {
    const called = sortsIn(nextWords(after));
    if (!called.length) return false;
    if (!own) {
      // Not `installation`: that is what it is mounted on, a ship for a radar.
      const names = [system.name, ...system.aliases].join(" . ");
      const text = system.summary.replace(APOSTROPHE, "’");
      const beside = spansOf(text, systems).flatMap((x) => [
        ...nextWords(text.slice(x.to), 3),
        ...wordsOf(text.slice(Math.max(0, x.from - NEAR_NAME), x.from)).slice(-2),
      ]);
      own = sortsIn([...wordsOf(names), ...beside]);
    }
    return own.length > 0 && !called.some((sort) => own!.includes(sort));
  };
}

/** How far before a name the two words before it are looked for. */
const NEAR_NAME = 40;

interface Span {
  from: number;
  to: number;
}

const spansOf = (s: string, names: readonly RegExp[]): Span[] =>
  names.flatMap((re) =>
    [...s.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length })),
  );

const wordsOf = (s: string) => (s.match(WORD) ?? []).map((w) => w.toLowerCase());
/** At most `max` words, and none that puts something else between the names. */
const plain = (ws: readonly string[], max: number) =>
  ws.length <= max && !ws.some((w) => BREAKS.test(w) || NOT_SAID.test(w) || OTHER_THING.test(w));

/** The next words of the same phrase: "F-35 fuselages", "F-16 engine parts". */
const nextWords = (after: string, count = 2) =>
  wordsOf(/^(?:’s)?[\s"»”™®]*([^\n.,;:!?()]*)/u.exec(after)?.[1] ?? "").slice(0, count);

/** "... its Krona", with nobody else named since the maker, whose it could be. */
function itsOwn(gap: string): boolean {
  const ws = [...(gap.match(WORD) ?? [])];
  const its = ws.reduce((last, w, i) => (ITS.has(w.toLowerCase()) ? i : last), -1);
  return (
    its >= 0 &&
    its <= 12 &&
    !gap.includes(",") &&
    !ws.some((w) => NOT_SAID.test(w.toLowerCase())) &&
    // "a contract with Lockheed Martin that completes its purchase of F-16s": the buyer's.
    !ws.slice(0, its).some((w) => /^(?:\p{Lu}|(?:that|which|who|and)$)/u.test(w)) &&
    plain(
      ws.slice(its + 1).map((w) => w.toLowerCase()),
      4,
    )
  );
}

/** The words from a maker to a system after it. */
function makerThenSystem(gap: string): boolean {
  const own = /^['’](?:s(?!\p{L}))?/iu.exec(gap);
  if (own) return !/[,(]/.test(gap) && plain(wordsOf(gap.slice(own[0].length)), 5);
  const built = /^-(?:built|made|developed|produced|designed|manufactured)(?!\p{L})/iu.exec(gap);
  if (built) return !gap.includes(",") && plain(wordsOf(gap.slice(built[0].length)), 5);
  // "General Atomics (GA-ASI) MQ-9": the maker's name in short.
  const rest = gap.replace(/^\s*\([^()]{2,40}\)/, "");
  const ws = wordsOf(rest);
  if (!ws.length) return /^\s*["«“„]?$/u.test(rest);
  if (itsOwn(rest)) return true;
  const verb = ws.findIndex(
    (w) => MAKES.has(w) || SHOWS.has(w) || MAKES_CYRILLIC.test(w) || MAKER_OF.test(w),
  );
  if (verb < 0 || verb > 4) return false;
  if (
    !plain(
      ws.slice(0, verb).filter((w) => !HELPS.has(w)),
      4,
    )
  )
    return false;
  // "X, developer of Y" and "X, which builds Y", but no comma once the verb is said.
  const at = rest.toLowerCase().indexOf(ws[verb]!);
  return !rest.slice(at).includes(",") && plain(ws.slice(verb + 1), 8);
}

/** The words from a system to a maker after it. */
function systemThenMaker(gap: string): boolean {
  if (/^["»”™®\s]*\(\s*$/u.test(gap)) return true;
  // "manufactured by EuroSAM (a joint venture of MBDA": the maker is the one before the bracket.
  if (/\([^)]*$/.test(gap)) return false;
  const ws = wordsOf(gap);
  const by = ws.lastIndexOf("by");
  if (by > 0) {
    const made = ws.slice(0, by).findIndex((w) => PARTICIPLE.has(w));
    if (made >= 0)
      return (
        by - made <= 3 &&
        plain(
          ws.slice(0, made).filter((w) => !BEFORE_BY.has(w)),
          5,
        ) &&
        plain(ws.slice(by + 1), 6)
      );
  }
  if (gap.includes(",")) return false;
  const of = ws.findIndex((w) => w === "from" || OF_MAKER.has(w));
  if (of >= 0) return of <= 5 && plain(ws.slice(0, of), 5) && plain(ws.slice(of + 1), 5);
  return by === 0 && plain(ws.slice(1), 5);
}

/** Whether a sentence says that one of `makers` makes one of `systems`, in a wording known here. */
function saysWhoMakes(
  sentence: string,
  systems: readonly RegExp[],
  makers: readonly RegExp[],
  isOther: (after: string) => boolean,
): boolean {
  const s = sentence.replace(APOSTROPHE, "’");
  const all = spansOf(s, makers);
  const ofSystem = all.length ? spansOf(s, systems) : [];
  // "Bayraktar TB2" is what the system is called, and says no more than that.
  const ofMaker = all.filter((m) => !ofSystem.some((x) => x.from <= m.from && m.to <= x.to));
  return ofSystem.some((x) =>
    ofMaker.some((m) => {
      const first = m.to <= x.from;
      if (!first && x.to > m.from) return false;
      const gap = first ? s.slice(m.to, x.from) : s.slice(x.to, m.from);
      if (gap.length > MAX_GAP || STOPS.test(gap)) return false;
      // "anti-Orca", "Orca-like": another system.
      if (/(?:anti|анти)[-\s]$/iu.test(s.slice(0, x.from))) return false;
      if (/^-\p{Ll}/u.test(s.slice(x.to))) return false;
      if (isOther(s.slice(x.to))) return false;
      if (first && nextWords(s.slice(x.to)).some((w) => OTHER_THING.test(w))) return false;
      // "The Orca (Boeing)", and not "(Boeing has no part in it)".
      if (!first && /\(\s*$/.test(gap) && !/^\s*[,)]/.test(s.slice(m.to))) return false;
      return first ? makerThenSystem(gap) : systemThenMaker(gap);
    }),
  );
}

export interface MakerReader {
  /** Whether a text names the maker at all, to be asked before anything costly. */
  mentions(text: string): boolean;
  /** The first sentence of a post that says the maker makes the system, as the post writes it. */
  sentence(text: string): string | undefined;
  /** Whether a stored sentence still says so under the names the two have now. */
  holds(quote: string): boolean;
}

/**
 * Reads posts for one system and one maker. A sentence also passes the test the Links page draws a
 * solid line by (`namesSystem`, `namesAny`), so what is stored is always shown as naming both.
 * Undefined when no name is long enough to look for. Whether the maker is anybody is asked of
 * `organisationReader` first.
 */
export function makerReader(
  system: Drone,
  maker: string,
  namesSystem: NamesSystem,
): MakerReader | undefined {
  const known = organisationNames(maker);
  const makers = finders([...known, ...known.map(withoutLegalForm)]);
  const systems = finders(catalogNames(system));
  if (!makers.length || !systems.length) return undefined;
  const isOther = otherSort(system, systems);
  const holds = (s: string) =>
    s.length <= MAX_SENTENCE &&
    saysWhoMakes(s, systems, makers, isOther) &&
    namesSystem(s, system) &&
    namesAny(s, known);
  const mentions = (text: string) => makers.some((re) => text.search(re) >= 0);
  return {
    mentions,
    holds,
    sentence: (text) =>
      mentions(text)
        ? rawSentencesOf(text)
            .map((s) => s.trim())
            .find((s) => fold(s) && holds(s))
        : undefined,
  };
}
