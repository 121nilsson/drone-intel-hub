import { mentionsName, phoneticText } from "./name-key";

/**
 * Whether a sentence brings in a subject of its own that the catalogue cannot see: a drone, a
 * missile or a variant that is not the system the claim is filed under, either unnamed ("A new
 * missile was shown", "Air defence also shot down three missiles", "Russia showed a jet-powered
 * version", "Показали новую ракету") or named by a designation the catalogue does not hold yet
 * ("Iran also unveiled the Shahed-238").
 *
 * Three identity paths pass a figure whose own sentence names no system: a context anchor, an
 * "It ..." chain and a post about one system. Each rests on the system being the only thing the
 * text talks about between its name and the figure. The catalogue cannot see a subject the post
 * never names, so the noun phrase has to: a class noun ("drone", "ракета") that is not this
 * system's own kind beside its name ("the Shahed-136 drone"), not a description of it ("Shahed-136
 * is an Iranian drone", "Лелека-100 — український БПЛА") and not a reference back ("the drone",
 * "этот дрон") is a second subject the figure may belong to.
 *
 * Read conservatively: a phrase it cannot place counts as a second subject. The cost of that error
 * is a claim left uncertain for the second reader; the cost of the other is a figure of an
 * unnamed system counted as this one's.
 */

interface Token {
  word: string;
  /** What stands between the previous token and this one: spaces and punctuation. */
  sep: string;
}

const TOKEN = /[\p{L}\p{N}](?:[\p{L}\p{N}'’.-]*[\p{L}\p{N}])?/gu;

function tokensOf(sentence: string): Token[] {
  const out: Token[] = [];
  let end = 0;
  for (const m of sentence.matchAll(TOKEN)) {
    out.push({ word: m[0].replace(/['’]s$/u, ""), sep: sentence.slice(end, m.index) });
    end = m.index + m[0].length;
  }
  return out;
}

const words = (list: string) => new RegExp(`^(?:${list})$`, "u");

/** Nouns for a thing that has a range, a speed or a warhead of its own. */
const REFERENT = words(
  [
    "drones?|uavs?|uas|ucavs?|missiles?|rockets?|munitions?|aircraft|airplanes?|planes?",
    "helicopters?|interceptors?|quadcopters?|decoys?|usvs?|ugvs?|uuvs?",
    "дрон(?:а|у|ом|е|і|и|ы|ов|ів|ам|ами|ах)?|бпла|бпак",
    "беспилотник(?:а|у|ом|е|и|ов|ам|ами|ах)?|безпілотник(?:а|у|ом|і|и|ів|ам|ами|ах)?",
    "ракет(?:а|ы|и|е|і|у|ой|ою|ам|ами|ах)?|самол[её]т(?:а|у|ом|е|ы|ов|ам|ами|ах)?",
    "літак(?:а|у|ом|и|ів|ам|ами|ах)?|вертол[её]т(?:а|у|ом|е|ы|ов)?|гелікоптер(?:а|у|ом|и|ів)?",
    "перехватчик(?:а|у|ом|е|и|ов)?|перехоплювач(?:а|у|ем|і|и|ів)?",
  ].join("|"),
);

/** Nouns too general to be a second subject unless something marks them as new. */
const GENERAL = words(
  [
    "systems?|platforms?|vehicles?|weapons?|models?|types?|craft|complex(?:es)?",
    "систем(?:а|ы|и|е|і|у|ой|ою|ам|ами|ах)?|комплекс(?:а|у|ом|е|и|ы|ов|ів)?",
    "модел(?:ь|и|і|ью|лю|ей)",
    "trucks?|tanks?|ships?|boats?|vessels?|frigates?|submarines?|guns?|howitzers?|cannons?",
    "вантажівк(?:а|и|у|ою)|грузовик(?:а|у|ом|и)?|танк(?:а|у|ом|и|ів|ов)?|катер(?:а|у|ом|и|ів|ов)?",
    "корабл(?:ь|я|ю|ем|і|и|ів|ей)|гармат(?:а|и|у|ою)?|пушк(?:а|и|у|ой)|гаубиц(?:я|а|і|ы|ю|у)",
  ].join("|"),
);

/** A variant is another system even beside this one's name: "a jet version of the Shahed-136". */
const VARIANT = words(
  [
    "versions?|variants?|modifications?|successors?|derivatives?|analogues?|analogs?|clones?",
    "верси(?:я|и|ю|ей|ях)|версі(?:я|ї|ю|єю|ях)|вариант(?:а|у|ом|е|ы|ов)?|варіант(?:а|у|ом|і|и|ів)?",
    "модификаци(?:я|и|ю|ей)|модифікаці(?:я|ї|ю|єю)|аналог(?:а|у|ом|е|и|ов|ів)?",
    "наследник(?:а|у|ом|и|ов)?|наступник(?:а|у|ом|и|ів)?",
  ].join("|"),
);

const NOVELTY = words(
  [
    "new|newer|newest|latest|next|another|other|others|second|different|modified|upgraded",
    "improved|unknown|unidentified|unnamed|experimental|prototype",
    "нов(?:ый|ая|ое|ые|ого|ой|ому|ую|ым|ых|ыми|ий|а|е|і|у|ої|ою|их|ими)|новейш\\p{L}*|новітн\\p{L}*",
    "друг(?:ой|ая|ое|ие|ого|ую|им|их|ий|а|е|і|у|ої)|інш(?:ий|а|е|і|у|ого|ої|им|их)",
    "ин(?:ой|ая|ое|ые|ого|ую)|неизвестн\\p{L}*|невідом\\p{L}*|неопознанн\\p{L}*",
    "модернизированн\\p{L}*|модернізован\\p{L}*|улучшенн\\p{L}*|покращен\\p{L}*",
    "экспериментальн\\p{L}*|експериментальн\\p{L}*",
  ].join("|"),
);

const ARTICLE = words("a|an");

/** Determiners that point back to something already named. "That" and "said" are left out: as
 * often a conjunction or a verb ("officials said drones ..."). */
const GIVEN = words(
  [
    "the|this|these|those|its|their|such|same|each|every|both",
    "этот|эта|это|эти|этого|этой|этому|этим|этих|эту|данн(?:ый|ая|ое|ые|ого|ой|ую|ым)",
    "указанн(?:ый|ая|ое|ые|ого|ой)|цей|ця|це|ці|цього|цієї|цьому|цим|цих|цю",
    "дан(?:ий|а|е|і|ого|ої)|вказан(?:ий|а|е|і|ого|ої)",
  ].join("|"),
);

/** A noun phrase after one of these describes the subject before it: "is a drone", "є дроном". */
const COPULA = words(
  [
    "is|was|are|were|be|been|being|as|remains?|became|becomes?|called|dubbed|named|designated",
    "является|являются|являлся|являлась|являлось|являлись|є|это|це|стал|стала|стали|став|стало",
  ].join("|"),
);

/** Words a noun phrase may carry between its determiner and its noun. */
const DESCRIPTOR = words(
  [
    "loitering|kamikaze|suicide|attack|strike|combat|cruise|ballistic|unmanned|uncrewed|jet|fpv",
    "reconnaissance|recon|surveillance|heavy|light|small|large|big|cheap|tactical|strategic",
    "military|armed|guided|aerial|naval|maritime|stealth|hypersonic|subsonic|supersonic",
    "propeller|turbojet|electric|autonomous|enemy|rival",
  ].join("|"),
);

const modifierLike = (w: string) =>
  w.includes("-") ||
  /^\p{N}/u.test(w) ||
  DESCRIPTOR.test(w) ||
  // Nationalities ("Iranian", "Turkish") and Cyrillic adjective endings.
  /(?:ian|ean|ican|ese|ish)$/u.test(w) ||
  /\p{Script=Cyrillic}(?:ий|ій|ый|ой|ая|яя|ое|ее|ые|ие|ого|его|ому|ему|ым|им|ую|юю|ых|их|ыми|ими|на|не|ні|ну|ної|ною|них|ного|ному|ним)$/u.test(
    w,
  );

/** A class noun before one of these is its modifier, not a subject: "drone attacks", "missile debris". */
const HEAD_AFTER = words(
  [
    "attacks?|strikes?|raids?|threats?|warfare|units?|operators?|pilots?|crews?|teams?|production",
    "factory|factories|plants?|defen[cs]e|debris|wreckage|fragments?|launch(?:es)?|launchers?",
    "boosters?|engines?|motors?|alerts?|programm?e?s?|industry|components?|parts?|sites?|bases?",
    "swarms?|waves?|barrages?|salvos?|sightings?|activity|hunters?|technology|makers?",
    "manufacturers?|footage|videos?|photos?|images?|countermeasures|jamming|detection|tracking",
  ].join("|"),
);

/** Russian and Ukrainian put the modifying noun after its head, in the genitive: "атака дронов". */
const HEAD_BEFORE = words(
  [
    "атака|атаки|атак|атаку|атакой|атаці|атакою|удар|удара|удары|ударов|удари|ударів|ударом",
    "налет|налета|налеты|наліт|нальоту|запуск|запуска|запуски|запусков|запусків|пуск|пуски",
    "пусков|пусків|обломки|обломков|уламки|уламків|производство|производства|виробництво",
    "виробництва|сбитие|збиття|волна|волну|хвиля|хвилю|рой|рій|применение|применения",
    "застосування|угроза|загроза",
  ].join("|"),
);

/** Words between a class noun and a name that make the name that noun's: "drones such as X". */
const LINKER = words(
  "including|incl|like|such|as|of|the|a|an|type|types|called|named|dubbed|known|типа|типу|тип|под|названием|назвою|включая|зокрема|кшталт|на",
);

const LISTING = words("including|incl|such|like|включая|зокрема|типа|типу");

const APPOSITION = /[—–]|\s-\s/u;
const CLAUSE_BREAK = /[,;:()[\]—–]|\s-\s/u;

/**
 * A token shaped like a system's designation: a letter first, a digit in it, four characters or
 * more ("Su-34", "Kh-101", "Shahed-238", "Mavic-3"). Shorter ones are as often units or ranks
 * ("km2", "Q3"), and the prefixes below are calendar and list words, not systems.
 */
const designationLike = (w: string) =>
  w.length >= 4 &&
  /^\p{L}[\p{L}\p{N}-]*$/u.test(w) &&
  /\p{N}/u.test(w) &&
  !/^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|top|day|week|page|part|phase|stage|round|zone|sector|level|grade|class|group|block|line|step|tier|covid)-?\p{N}/u.test(
    w,
  );

/** A designation beside one of these is a part the system carries: "a Mado MD-550 engine". */
const COMPONENT = words(
  [
    "engines?|motors?|radars?|cameras?|warheads?|receivers?|modules?|chips?|antennas?|antennae",
    "modems?|processors?|seekers?|sensors?|batter(?:y|ies)|servos?|transmitters?|transceivers?",
    "terminals?|boards?|controllers?|turbojets?|turbofans?|propellers?|autopilots?|gimbals?",
    "двигател\\p{L}*|двигун\\p{L}*|мотор\\p{L}*|камер\\p{L}*|антен\\p{L}*|модул\\p{L}*|модем\\p{L}*",
    "приемник\\p{L}*|приймач\\p{L}*|процессор\\p{L}*|процесор\\p{L}*|автопилот\\p{L}*",
    "автопілот\\p{L}*|боеголовк\\p{L}*|рлс|гсн|бч",
  ].join("|"),
);

/** Verbs that say what the system is fitted with: "powered by a Limbach L550E". */
const FITTED = words(
  "powered|driven|equipped|fitted|uses|using|use|оснащ\\p{L}*|обладнан\\p{L}*|использу\\p{L}*|використову\\p{L}*",
);

/** Letters, number and the letters after it, folded across scripts: "шахеда-136" is shaheda/136. */
function designationParts(s: string) {
  const m = /^(\p{L}+) ?(\p{N}+)(\p{L}*)$/u.exec(phoneticText(s));
  return m ? { letters: m[1]!, number: m[2]!, suffix: m[3]! } : undefined;
}

/**
 * Whether a designation is this system's own in an inflected form the name match does not see:
 * "Шахеда-136" for Shahed-136, "Герани-2" for Geran-2. Same number and same letters after it, and
 * the same first four letters. "Shahed-136M" stays another system.
 */
function ownInflection(token: string, ownNames: readonly string[]): boolean {
  const t = designationParts(token);
  if (!t) return false;
  return ownNames.some((name) => {
    const n = designationParts(name);
    if (!n || n.number !== t.number || n.suffix !== t.suffix) return false;
    const stem = Math.min(4, n.letters.length, t.letters.length);
    return n.letters.slice(0, stem) === t.letters.slice(0, stem);
  });
}

/** The names of the system the claim is filed under: `catalogNames` of its catalogue entry. */
export function introducesSubject(sentence: string, ownNames: readonly string[]): boolean {
  const ts = tokensOf(sentence);
  const isOwnName = (s: string) =>
    ownNames.some((name) => mentionsName(s, name)) || ownInflection(s, ownNames);
  const span = (from: number, to: number) =>
    ts
      .slice(from, to + 1)
      .map((t) => t.word)
      .join(" ");
  // A name, not a span that merely contains one: "shahed-136 drone" holds the name but is not it.
  const isName = (from: number, to: number) =>
    from >= 0 &&
    to < ts.length &&
    isOwnName(span(from, to)) &&
    (from === to || (!isOwnName(span(from + 1, to)) && !isOwnName(span(from, to - 1))));
  const nameEndsAt = (j: number) => [1, 2, 3].some((n) => isName(j - n + 1, j));
  const nameStartsAt = (j: number) => [1, 2, 3].some((n) => isName(j, j + n - 1));
  return ts.some(
    (_, i) =>
      unlistedDesignation(ts, i, nameEndsAt) || secondSubject(ts, i, nameEndsAt, nameStartsAt),
  );
}

/** A designation that is not this system's and not a part it carries. */
function unlistedDesignation(
  ts: readonly Token[],
  i: number,
  nameEndsAt: (j: number) => boolean,
): boolean {
  const w = ts[i]!.word;
  if (!designationLike(w) || nameEndsAt(i)) return false;
  const near = [ts[i - 1], ts[i + 1], ts[i + 2]].map((t) => t?.word ?? "");
  if (near.some((t) => COMPONENT.test(t))) return false;
  return ![1, 2, 3, 4].some((k) => FITTED.test(ts[i - k]?.word ?? ""));
}

function secondSubject(
  ts: readonly Token[],
  i: number,
  nameEndsAt: (j: number) => boolean,
  nameStartsAt: (j: number) => boolean,
): boolean {
  const w = ts[i]!.word;
  const kind = VARIANT.test(w)
    ? "variant"
    : REFERENT.test(w)
      ? "referent"
      : GENERAL.test(w)
        ? "general"
        : undefined;
  if (!kind) return false;
  const cyrillic = /\p{Script=Cyrillic}/u.test(w);

  if (kind !== "variant") {
    // The noun is part of this system's name, or a modifier of another noun.
    if (nameStartsAt(i) || nameEndsAt(i)) return false;
    const next = ts[i + 1]?.word ?? "";
    if (!cyrillic && HEAD_AFTER.test(next) && !CLAUSE_BREAK.test(ts[i + 1]!.sep)) return false;
    const prev = ts[i - 1]?.word ?? "";
    if (cyrillic && HEAD_BEFORE.test(prev)) return false;
    if (!cyrillic && /^(?:of|by)$/u.test(prev) && HEAD_AFTER.test(ts[i - 2]?.word ?? ""))
      return false;
    // "drones such as the Shahed-136", "дрони типу Shahed": the noun is this system's kind.
    for (let k = i + 1; k < ts.length && k <= i + 4; k++) {
      // "Unlike other drones, the Shahed-136 ...": a comma ends the phrase, unless what follows
      // it lists the noun's members ("90 drones, including Shahed-136").
      if (CLAUSE_BREAK.test(ts[k]!.sep) && !(k === i + 1 && LISTING.test(ts[k]!.word))) break;
      if (nameStartsAt(k)) return false;
      const t = ts[k]!.word;
      if (!LINKER.test(t) && !modifierLike(t)) break;
    }
  }

  // Walk back over the noun phrase to what opens it.
  let novel = false;
  let bound = false;
  let opener: "article" | "given" | "predicate" | "start" | "none" = "none";
  for (let j = i - 1; ; j--) {
    const sep = ts[j + 1]!.sep;
    if (j < 0) {
      opener = "start";
      break;
    }
    if (CLAUSE_BREAK.test(sep)) {
      // "Лелека-100 — український БПЛА": a dash after this system's name describes it.
      opener = APPOSITION.test(sep) && nameEndsAt(j) ? "predicate" : "none";
      break;
    }
    if (i - j > 5) break;
    const t = ts[j]!.word;
    if (NOVELTY.test(t)) {
      novel = true;
      continue;
    }
    if (ARTICLE.test(t) || GIVEN.test(t)) {
      // "Shahed-136, an Iranian drone", "Geran-2, the Russian version of ...": an apposition.
      const describes =
        (j > 0 && COPULA.test(ts[j - 1]!.word) && !afterWellOrSuch(ts, j - 1)) ||
        (j > 0 && CLAUSE_BREAK.test(ts[j]!.sep) && nameEndsAt(j - 1));
      opener = describes ? "predicate" : ARTICLE.test(t) ? "article" : "given";
      break;
    }
    if (COPULA.test(t) && !afterWellOrSuch(ts, j)) {
      opener = "predicate";
      break;
    }
    if (nameEndsAt(j)) {
      bound = true;
      continue;
    }
    if (modifierLike(t)) continue;
    break;
  }

  // A noun phrase that describes a named subject is that subject.
  if (opener === "predicate") return false;
  if (kind === "variant") return true;
  if (bound) return false;
  if (novel) return true;
  if (kind === "general") return false;
  if (opener === "given") return false;
  if (opener === "article") return true;
  // A bare noun. English marks what it has already named with "the"; Russian and Ukrainian, which
  // have no articles, put it first in the sentence, so only a bare Cyrillic noun at the start
  // points back.
  return !(cyrillic && opener === "start");
}

/** "as well as missiles", "such as drones": not the copula "as". */
const afterWellOrSuch = (ts: readonly Token[], j: number) =>
  ts[j]!.word === "as" && /^(?:well|such)$/u.test(ts[j - 1]?.word ?? "");
