import { mentionsName } from "./name-key";
import { figureDigits } from "./target-check";

/**
 * Whether a sentence states a property of something it names that is not this system: "The Zarnitsa
 * has a range of 56 km", "Тир має дальність 56 км", "Its rival weighs 40 kg". The catalogue cannot
 * see such a subject (it holds no Zarnitsa, or holds a name too short to count) and
 * verification-subject.ts looks for class nouns and designations, which these have none of. What
 * gives them away is grammar: a name, or a counterpart noun, standing as the subject of a verb that
 * takes a property.
 *
 * Reads the sentence as the post writes it, since only the capital tells a name from a word. A
 * sentence's first word is always capitalised, so there it counts as a name only when nothing marks
 * it as a common one: this list, or the same word in lower case elsewhere in the post. An unknown
 * word is read as a name: the error that costs is a figure of another system, not a wait.
 */

const w = (list: string) => new RegExp(`^(?:${list})$`, "iu");

const ARTICLE = w("the|a|an");
const LEADING_CONJUNCTION = w(
  "while|whereas|but|and|though|although|however|also|а|але|но|проте|однак|однако|тоді|тогда|як|как|водночас|и|і|та|также|також",
);

const POSSESSIVE = w("its|their|his|його|їх|їхній|его|их");

/** Verbs, and the predicates used as verbs, that take a property of their subject. */
const PROPERTY_VERB = w(
  [
    "has|have|had|is|was|are|were|weighs?|weighed|carr(?:y|ies|ied)|reach(?:es|ed)?|fl(?:y|ies|ew)",
    "can|could|may|will|would|features?|us(?:es|ed)|boasts?|offers?|measures?|costs?|travels?|cruis(?:es|ed)",
    "covers?|achieves?|provides?|operates?|delivers?|exceeds?|holds?|hits?|strikes?|runs?|sails?|stands?",
    "долав|долала|долали|літав|літала|літали|досягав|досягала|сягав|сягала|важив|важила|ніс|несла|розвивав|розвивала|міг|могла|становила|коштував|коштувала",
    "весил|весила|летал|летала|летали|пролетал|пролетала|достигал|достигала|н[её]с|несла|развивал|развивала|мог|могла|составляла|стоил|стоила|преодолевал|преодолевала",
    "має|мають|мав|мала|важить|розвиває|досягає|сягає|летить|долає|несе|може|можуть|становить|коштує|літає",
    "вражає|перевозить|забезпечує|використовує|працює|володіє|здатн\\p{L}*|оснащен\\p{L}*|є",
    "имеет|имеют|имел|имела|весит|развивает|достигает|летит|преодолевает|нес[её]т|может|могут|составляет",
    "стоит|летает|поражает|перевозит|обеспечивает|использует|работает|обладает|способ\\p{L}*|является",
  ].join("|"),
);
const ADVERB = w(
  "reportedly|also|now|currently|still|only|reliably|already|itself|allegedly|нині|вже|також|зараз|теж|сейчас|уже|также|тоже|ныне|якобы|нібито",
);

/** Adjectives and small words that stand between a subject's article and its name, or before its verb. */
const MODIFIER = w(
  "older|newer|new|old|larger|smaller|heavier|lighter|faster|slower|cheaper|similar|latest|original|russian|ukrainian|iranian|american|chinese|turkish|only|even|just|лише|тільки|навіть|только|лишь|даже|не|not",
);

/** What introduces the thing a subject is measured against: "than X", "unlike X", "ніж X". */
const COMPARISON =
  /(?<!\p{L})(?:than|unlike|compared (?:with|to)|as opposed to|in contrast (?:with|to)|ніж|чем|на відміну від|порівняно (?:з|із|зі)|[ву] порівнянні (?:з|із|зі)|в отличи[ие] от|по сравнению со?|в сравнении со?)\s+(?:the\s+)?$/iu;

const RELATIVE = w("which|that|як(?:ий|а|е|і)|котор(?:ый|ая|ое|ые)|що");

/** Nouns for a thing set beside this system: they need no capital to be another subject. */
const COUNTERPART = w(
  "rivals?|competitors?|predecessors?|successors?|counterparts?|cousins?|siblings?|конкурент\\p{L}*|попередни\\p{L}*|наступни\\p{L}*|суперни\\p{L}*|предшественни\\p{L}*|преемни\\p{L}*|соперни\\p{L}*",
);

/** Class nouns and the attributes a genitive name hangs on: "ракета Зарница", "дальність Зарниці". */
const HEAD_NOUN = w(
  [
    "drones?|uavs?|uas|missiles?|rockets?|systems?|aircraft|interceptors?|munitions?|vehicles?|boats?|radars?|range|speed|weight|payload|endurance|of",
    "дрон\\p{L}?|бпла|ракет\\p{L}?|комплекс\\p{L}?|систем\\p{L}?|безпілотни\\p{L}*|беспилотни\\p{L}*|перехоплювач\\p{L}?|перехватчик\\p{L}?|апарат\\p{L}?|аппарат\\p{L}?|радар\\p{L}?|катер\\p{L}?",
    "дальніст\\p{L}*|дальност\\p{L}*|швидкіст\\p{L}*|скорост\\p{L}*|маса|масса|вага|вес|польоту|пол[её]та",
  ].join("|"),
);

/** Words that open a sentence in capitals without being a name. */
const COMMON = w(
  [
    "it|its|they|their|this|that|these|those|he|she|his|her|we|our|you|i|there|here|what|which|who|each|every|both|all|some|many|most|one|two|three|another|others?|such|no|none|if|when|as|in|on|at|by|for|with|from|to|according|under|after|before|during",
    "range|speed|weight|payload|endurance|altitude|ceiling|length|width|height|wingspan|warhead|mass|diameter|price|cost|maximum|minimum|total|top|cruising|cruise|operational|combat|detection|flight|service|takeoff|power|guidance|navigation|control|propulsion|engines?|sensors?|batter(?:y|ies)|cameras?",
    "drones?|uavs?|uas|ugvs?|usvs?|missiles?|rockets?|systems?|aircraft|platforms?|vehicles?|vessels?|boats?|radars?|lasers?|turrets?|launchers?|interceptors?|munitions?|operators?|pilots?|crews?|soldiers?|troops|developers?|engineers?|experts?|officials?|users?|company|manufacturer|army|navy|air|force|forces|production|serial|basic|standard",
    "characteristics|specifications?|specs|features?|performance|parameters|dimensions|details|advantages|capabilities|armament|summary|overview|photos?|images?|videos?|source|sources",
    "характеристик\\p{L}*|особливост\\p{L}*|особенност\\p{L}*|параметр\\p{L}*|переваг\\p{L}*|преимуществ\\p{L}*|можливост\\p{L}*|возможност\\p{L}*|технічн\\p{L}*|техническ\\p{L}*|фото|відео|видео|джерел\\p{L}*|источник\\p{L}*|ттх",
    "він|вона|воно|вони|це|цей|ця|ці|його|її|їх|їхн\\p{L}*|той|та|те|ті|ми|ви|один|одна|два|три|у|в|на|за|з|до|від|при|для|після|під|також|крім|якщо|коли|усі|всі|кож\\p{L}*",
    "он|она|оно|они|это|этот|эта|эти|его|е[её]|их|тот|мы|вы|одна|во|с|со|к|от|после|под|кроме|если|когда|все|кажд\\p{L}*|также",
    "дальніст\\p{L}*|дальност\\p{L}*|швидкіст\\p{L}*|скорост\\p{L}*|маса|масса|вага|вес|довжина|длина|ширина|висота|высота|розмах|размах|стеля|потолок|радіус|радиус|тривалість|продолжительность|вартість|стоимость|ціна|цена|максимальн\\p{L}*|мінімальн\\p{L}*|минимальн\\p{L}*|крейсерськ\\p{L}*|крейсерск\\p{L}*|бойов\\p{L}*|боев\\p{L}*|корисн\\p{L}*|полезн\\p{L}*|потужність|мощность|час|время|запас|заявлен\\p{L}*|калібр|калибр",
    "дрон\\p{L}*|бпла|безпілотн\\p{L}*|беспилотн\\p{L}*|ракет\\p{L}*|комплекс\\p{L}*|систем\\p{L}*|апарат\\p{L}*|аппарат\\p{L}*|платформ\\p{L}*|машин\\p{L}*|установк\\p{L}*|робот\\p{L}*|радар\\p{L}*|станц\\p{L}*|катер\\p{L}*|турел\\p{L}*|модул\\p{L}*|перехоплювач\\p{L}*|перехватчик\\p{L}*|літак\\p{L}*|самол[её]т\\p{L}*|виріб|изделие|двигун\\p{L}*|двигател\\p{L}*|озброєння|вооружение|оператор\\p{L}*|пілот\\p{L}*|пилот\\p{L}*|розробник\\p{L}*|разработчик\\p{L}*|виробник\\p{L}*|производител\\p{L}*|компані\\p{L}*|компани\\p{L}*|нов\\p{L}{1,3}|сам\\p{L}{0,2}",
  ].join("|"),
);

interface Word {
  text: string;
  sep: string;
}

const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}'’.-]*[\p{L}\p{N}])?/gu;

function wordsOf(sentence: string): Word[] {
  const out: Word[] = [];
  let end = 0;
  for (const m of sentence.matchAll(WORD)) {
    out.push({ text: m[0], sep: sentence.slice(end, m.index) });
    end = m.index + m[0].length;
  }
  return out;
}

/** The words a post writes in lower case: a capitalised one among them only opens a sentence. */
export const lowerCaseWords = (text: string): ReadonlySet<string> =>
  new Set(text.match(/(?<![\p{L}\p{N}-])\p{Ll}[\p{L}'’-]*/gu) ?? []);

/** The end of an aside that starts at `i`: "(R-360)", ", by contrast,", ", який порівнюють з X,". */
function afterAside(ws: readonly Word[], i: number): number {
  const sep = ws[i]?.sep ?? "";
  if (!/[,(—–]/u.test(sep)) return i;
  for (let k = i + 1; k < ws.length && k <= i + 14; k++) if (/[,)—–]/u.test(ws[k]!.sep)) return k;
  return i;
}

/**
 * Whether a line is a heading that names something other than this system over a list: "Zarnitsa"
 * and then "• Range: 56 km". One or two words, each a name by the same reading as a subject's; a
 * table row is none.
 */
export function headsForeignList(
  line: string,
  next: string | undefined,
  ownNames: readonly string[],
  lowerCase: ReadonlySet<string>,
): boolean {
  if (!next || !/^\s*(?:[-*•–|✦▪]|\p{L}[^.!?\n]{0,40}:\s*\S)/u.test(next)) return false;
  const ws = wordsOf(line);
  if (!ws.length || ws.length > 2 || /\||[.!?,]\s*$/u.test(line)) return false;
  return (
    ws.every(
      ({ text }) =>
        /^\p{Lu}/u.test(text) && !COMMON.test(text) && !lowerCase.has(text.toLowerCase()),
    ) && !ownNames.some((n) => mentionsName(line, n))
  );
}

/** A row of a table whose first cell is a name that is not this system's: "Zarnitsa | 56 km". */
function rowOfAnother(
  line: string,
  ownNames: readonly string[],
  lowerCase: ReadonlySet<string>,
): boolean {
  const cell = /^[\s|]*([^|]+)\|[^|]*\d/u.exec(line)?.[1];
  const ws = cell ? wordsOf(cell) : [];
  return (
    ws.length > 0 &&
    ws.length <= 3 &&
    ws.every(
      ({ text }) =>
        /^\p{Lu}/u.test(text) && !COMMON.test(text) && !lowerCase.has(text.toLowerCase()),
    ) &&
    !ownNames.some((n) => mentionsName(cell!, n))
  );
}

/** Verbs whose object is a thing the sentence brings in: "the army received the Zarnitsa". */
const BRINGS_IN = w(
  "received|got|bought|purchased|ordered|acquired|unveiled|showed|presented|introduced|отрима(?:в|ла|ли|ло)|купи(?:в|л|ла|ли|ло)|придба(?:в|ла|ли)|замови(?:в|ла|ли)|показа(?:в|л|ла|ли)|представи(?:в|л|ла|ли)|получи(?:л|ла|ли|ло)|закупи(?:в|л|ла|ли)|приобр[её](?:л|ла|ли)|заказа(?:л|ла|ли)",
);
/** Of those, the ones whose object is a product even without a name: "Sweden ordered naval guns". */
const ORDERS = w(
  "bought|purchased|ordered|купи(?:в|л|ла|ли|ло)|придба(?:в|ла|ли)|замови(?:в|ла|ли)|закупи(?:в|л|ла|ли)|приобр[её](?:л|ла|ли)|заказа(?:л|ла|ли)",
);

/** Whether a sentence that does not name this system brings in another as the object of its verb. */
export function bringsInAnother(sentence: string, ownNames: readonly string[]): boolean {
  const ws = wordsOf(sentence);
  const at = ws.findIndex((x, i) => i > 0 && BRINGS_IN.test(x.text));
  if (at < 0 || ownNames.some((n) => mentionsName(sentence, n))) return false;
  let i = at + 1;
  const open = () => i < ws.length && !BREAK.test(ws[i]!.sep);
  if (ORDERS.test(ws[at]!.text)) return open();
  while (open() && i < at + 4 && (ARTICLE.test(ws[i]!.text) || HEAD_NOUN.test(ws[i]!.text))) i++;
  return open() && /^\p{Lu}/u.test(ws[i]!.text) && !COMMON.test(ws[i]!.text);
}

/**
 * What stands before a name that a sentence only measures against or aims at: "smaller than the X",
 * "has downed 300 X drones", "захищатимуть Київ від X", "создали для охоты на X".
 */
const OBJECT_OF =
  /(?<!\p{L})(?:(?:than|ніж|чем|\p{L}+ш(?:ий|а|е|і)\s+за)(?:\s+[^\s.,;:]+){0,2}|(?:defend|protect|захи[сщ]|защи[тщ]|оборон)\p{L}*(?:\s+[^\s.,;:]+){0,4}\s+(?:from|against|від|от|проти|против)(?:\s+[^\s.,;:]+){0,2}|(?:down(?:s|ed|ing)|sh(?:o|oo)t(?:s|ing)? down|hunt(?:s|ed|ing)?|intercept(?:s|ed|ing)?|destroy(?:s|ed|ing)?|against|збива\p{L}*|збив|збил[аио]|сбива\p{L}*|сбил[аио]?|знищ(?:ив|ил|ув|ую|ен)\p{L}*|уничтож\p{L}+|перехопи\p{L}*|перехоплю(?:є|ют|ва)\p{L}*|перехоплен\p{L}*|перехват(?:а|у|ом|ил|ыв)\p{L}*|полюван\p{L}*|полю[єю]\p{L}*|охот(?:а|ы|е|у|ит|ят)\p{L}*|проти|против)(?:\s+[^\s.,;:]+){0,5})\s+[«"“„]?$/iu;

/** Whether every place a sentence names this system is such an object: it is about something else. */
export function namedAsObject(sentence: string, ownNames: readonly string[]): boolean {
  const ws = wordsOf(sentence);
  const isOwn = (from: number, to: number) =>
    ownNames.some((n) => mentionsName(joined(ws, from, to), n));
  let named = false;
  let before = "";
  for (let i = 0; i < ws.length; i++) {
    before += ws[i]!.sep;
    // The name starts here: the words from here on hold it, and from the next one they do not.
    if ([1, 2, 3, 4].some((n) => isOwn(i, i + n) && !isOwn(i + 1, i + n))) {
      if (!OBJECT_OF.test(before)) return false;
      named = true;
    }
    before = (before + ws[i]!.text).slice(-OBJECT_REACH);
  }
  return named;
}

/** How far back the words before a name are read. */
const OBJECT_REACH = 120;

/** A Cyrillic adjective: before a class noun it describes ("Морський дрон має"), it does not name. */
const ADJECTIVE = /^\p{Script=Cyrillic}{2,}(?:ий|ій|ый|ой|а|я|е|є|ое|ее|ая|яя|і|ї|ые|ие)$/iu;

const CLAUSE_START = /[,;:.()—–•\n]/u;
const BREAK = /[,;:()—–]/u;

/** The subject that opens the clause at `start`, when it is a name or a counterpart and has a property. */
function foreignAtClause(
  ws: readonly Word[],
  start: number,
  isOwn: (s: string) => boolean,
  lowerCase: ReadonlySet<string>,
): { asideFrom: number; asideTo: number } | undefined {
  const at = (i: number) => ws[i]?.text ?? "";
  const breaks = (i: number) => BREAK.test(ws[i]?.sep ?? "");
  const nameWord = (i: number) => {
    const { text, sep } = ws[i]!;
    if (COMMON.test(text)) return false;
    if (/[«"“„]\s*$/u.test(sep) && i > 0) return true;
    if (!/^\p{Lu}/u.test(text)) return false;
    if (ADJECTIVE.test(text) && HEAD_NOUN.test(at(i + 1)) && !breaks(i + 1)) return false;
    // Inside a sentence a capital is a name's; first, only when nothing marks a common word.
    return i > 0 || !lowerCase.has(text.toLowerCase());
  };
  let i = start;
  while (i < start + 2 && LEADING_CONJUNCTION.test(at(i))) i++;
  // A name takes no "a": "an Iranian-designed drone" describes, and a new one is a class noun's matter.
  if (/^an?$/iu.test(at(i))) return undefined;
  if (ARTICLE.test(at(i)) || POSSESSIVE.test(at(i))) i++;
  for (
    let k = 0;
    k < 4 && (HEAD_NOUN.test(at(i)) || ARTICLE.test(at(i)) || MODIFIER.test(at(i)));
    k++
  )
    i++;
  if (i >= ws.length) return undefined;
  const from = i;
  if (COUNTERPART.test(at(i))) i++;
  else {
    while (i < ws.length && i < from + 4 && (i === from || !breaks(i)) && nameWord(i)) i++;
    if (i === from) return undefined;
    if (isOwn(joined(ws, start, i))) return undefined;
  }
  // "The Zarnitsa's range is", "the Zarnitsa drone has".
  for (let k = 0; k < 2 && !breaks(i) && HEAD_NOUN.test(at(i)); k++) i++;
  const asideFrom = i;
  i = afterAside(ws, i);
  const asideTo = i;
  for (let k = 0; k < 2 && (ADVERB.test(at(i)) || MODIFIER.test(at(i))); k++) i++;
  return PROPERTY_VERB.test(at(i)) && !/[.;:]/u.test(ws[i]!.sep)
    ? { asideFrom, asideTo }
    : undefined;
}

const joined = (ws: readonly Word[], from: number, to: number) =>
  ws
    .slice(from, to)
    .map((x) => x.text)
    .join(" ");

export function namesForeignSubject(
  sentence: string,
  ownNames: readonly string[],
  lowerCase: ReadonlySet<string>,
): boolean {
  if (rowOfAnother(sentence, ownNames, lowerCase)) return true;
  const ws = wordsOf(sentence);
  const isOwn = (s: string) => ownNames.some((n) => mentionsName(s, n));
  return ws.some(
    (x, i) => (i === 0 || CLAUSE_START.test(x.sep)) && !!foreignAtClause(ws, i, isOwn, lowerCase),
  );
}

/**
 * Whether a sentence that does name this system names it only beside another subject: in an aside on
 * it ("The Zarnitsa, which outranges the Shahed-136, has a range of 56 km"), as what it is compared
 * with ("Compared with the Shahed-136, the Zarnitsa has ..."), or as whose counterpart it is ("The
 * Shahed-136's rival has ..."). A sentence that names this system anywhere else is about it as far
 * as grammar tells.
 */
export function namedOnlyBeside(
  sentence: string,
  ownNames: readonly string[],
  lowerCase: ReadonlySet<string>,
): boolean {
  const ws = wordsOf(sentence);
  const isOwn = (s: string) => ownNames.some((n) => mentionsName(s, n));
  if (
    ws.some(
      (x, i) =>
        COUNTERPART.test(x.text) &&
        PROPERTY_VERB.test(ws[i + 1]?.text ?? "") &&
        /['’]s$/u.test(ws[i - 1]?.text ?? "") &&
        isOwn(joined(ws, Math.max(0, i - 3), i)),
    )
  )
    return true;
  const starts = ws.flatMap((x, i) => (i === 0 || CLAUSE_START.test(x.sep) ? [i] : []));
  const found = starts.flatMap((i) => foreignAtClause(ws, i, isOwn, lowerCase) ?? []);
  if (!found.length) return false;
  const inAside = (i: number) => found.some((f) => i >= f.asideFrom && i < f.asideTo);
  // What is left of the sentence once the asides and the names after a comparison are taken out.
  let left = "";
  let skip = 0;
  ws.forEach((x, i) => {
    if (inAside(i)) return;
    if (skip > 0 && !BREAK.test(x.sep)) {
      skip--;
      return;
    }
    skip = 0;
    left += x.sep;
    if (COMPARISON.test(left)) {
      // The name compared with, up to the longest a name of this system runs to.
      const length = [3, 2, 1].find(
        (n) => isOwn(joined(ws, i, i + n)) && !isOwn(joined(ws, i + 1, i + n)),
      );
      // "Lighter than the 2S4, which weighs 27 t": the relative clause is about this system.
      if (length && [1, 2, 3].some((n) => RELATIVE.test(ws[i + n]?.text ?? "")))
        return void (left += x.text);
      if (length) {
        skip = length - 1;
        left += " ";
        return;
      }
    }
    left += x.text;
  });
  return !isOwn(left);
}

/** "while that of the G4", "тоді як у": the same property, of something else. */
const PROPERTY_OF_ANOTHER =
  /(?<![\p{L}\p{N}])(?:(?:while|whereas) (?:that|those) of|(?:тоді|тогда) (?:як|как) (?:у|в)|в то время как у|в той час як у)(?![\p{L}\p{N}])/gu;
/** The clause goes back to this system. */
const BACK_TO_OWN = /(?<!\p{L})(?:its?|this|його|її|цей|его|её|ее|этот)(?!\p{L})/u;
/** The figure stands within this many characters of the words; it also bounds the reading's cost. */
const PROPERTY_REACH = 120;

/**
 * Whether the figure is given to what this system is set beside: "the Geran 3 cruise speed is around
 * 370 km/h while that of the G4 is between 350 and 500 km/h". The other need not be a name the
 * catalogue holds. The figure must stand after the words in the same clause, with none of this
 * system's names between, wherever the passage has it. Folded text; it only holds a figure.
 */
export function figureOfAnother(
  passage: string,
  figure: string,
  ownNames: readonly string[],
): boolean {
  if (!figure) return false;
  const turns = [...passage.matchAll(PROPERTY_OF_ANOTHER)].map((m) => m.index + m[0].length);
  if (!turns.length) return false;
  let found = false;
  let next = 0;
  for (let at = passage.indexOf(figure); at >= 0; at = passage.indexOf(figure, at + 1)) {
    // "5 km" is not in "15 km" or "2.5 km".
    if (/^\d/.test(figure) && /\d[.,]?$/.test(passage.slice(Math.max(0, at - 2), at))) continue;
    while (next < turns.length && turns[next]! <= at) next++;
    const turn = turns[next - 1];
    if (turn === undefined || at - turn > PROPERTY_REACH) return false;
    const between = passage.slice(turn, at);
    if (/[.;:](?!\d)|,(?!\d)/.test(between) || BACK_TO_OWN.test(between.replace(/^\s*its /, "")))
      return false;
    if (ownNames.some((n) => mentionsName(between, n))) return false;
    found = true;
  }
  return found;
}

/** Words that may stand between a comparison and the name: "similar to the US MQ-9 Reaper" of Reaper. */
const BEFORE_NAME = String.raw`(?:(?:the|its|an?|us|u\.s\.|american|russian|iranian|ukrainian|chinese|turkish|israeli|soviet|older|earlier|original|famous|well-known|американськ\p{L}*|російськ\p{L}*|іранськ\p{L}*|американск\p{L}*|российск\p{L}*|иранск\p{L}*|\p{L}{1,4}-\d{1,3}\p{L}?)\s){0,3}[«"“„]?`;
/**
 * What makes the name after it only a yardstick: "smaller than the X", "similar to the X". "Than" is
 * followed at once by the name, so "more than 500 X drones" is a count and no comparison.
 */
const MEASURED_AGAINST = new RegExp(
  String.raw`(?<!\p{L})(?:than|similar to|comparable (?:to|with)|resembl(?:es|ed|ing)|unlike|compared (?:to|with)|in contrast (?:to|with)|ніж|чем|схож\p{L}{0,3} на|подібн\p{L}{0,3} до|похож\p{L}{0,3} на|на відміну від|порівняно (?:з|із|зі)|в отличи[ие] от|по сравнению со?)\s${BEFORE_NAME}$`,
  "iu",
);
/**
 * "compared to 480 km/h, 15,000 meters, and 1,900 km for the X": what stands between is the X's. A
 * figure must follow the comparison, and not a year: "compared to last year the range for the X has
 * grown to 2,000 km" is about the X.
 */
const GIVEN_FOR = new RegExp(
  String.raw`(?<!\p{L})(?:compared (?:to|with)|versus|порівняно (?:з|із|зі)|по сравнению со?)\s(?:(?!for\s|у\s|в\s|для\s)[\p{L}-]{1,15}\s){0,5}[$€£~≈]?(?!(?:19|20)\d\d(?:[,.;)]|\s(?:for|when|the|у|в|для|и|та|і)(?!\p{L})))\d(?:(?!compared)[^;!?]){0,160}?\s(?:for|у|в|для)\s${BEFORE_NAME}$`,
  "iu",
);
/** The noun that may follow the name: "the X drone's 50 kg", "the X missile, which". */
const NAME_NOUN =
  /^\s(?:drones?|uavs?|uas|missiles?|rockets?|munitions?|systems?|aircraft|interceptors?|lasers?|radars?|дрон\p{L}{0,3}|бпла|ракет\p{L}{0,3}|комплекс\p{L}{0,3}|систем\p{L}{0,3})(?!\p{L})/u;
/**
 * What right after the name is the named system's own: "the X's 50 kg payload and 2,000 km range",
 * "the X (range 2,000 km, payload 50 kg)", "than the X at 185 km/h". It ends with the clause, or where
 * the sentence goes back to the other: "the X's 1,400 kg it carries 480".
 */
const OWN_AFTER =
  /^(?:['’]s\s(?:(?!(?<!\p{L})(?:it|its|while|but|the)(?!\p{L}))(?:[^,;.!?]|[.,](?=\d))){0,80}|\s?\([^)]{0,80}|\s?[—–]\s?(?:[^,;.!?—–]|[.,](?=\d)){0,60}|\sat\s\d[\d.,]{0,8})/u;
/** A clause that goes on about the name: "lighter than the 2S4, which weighs 27 t", "швидкість якого". */
const GOES_ON =
  /^,?\s(?:[\p{Script=Cyrillic}]{3,15}\s)?(?:which|that|whose|як(?:ий|а|е|і|ого|ої|их|ому|им)|котор\p{L}{2,3})(?!\p{L})/u;
/** How far before a name the words are read, which also bounds the reading's cost. */
const YARDSTICK_REACH = 240;
const MAX_YARDSTICKS = 20;

/**
 * Whether a passage names this system only as what something else is measured against, and the figure
 * is not the one it is measured by. "Its top speed is 370 km/h, compared to 480 km/h for the Reaper"
 * gives the Reaper 480 and not 370; "Smaller than the Arrow 2, the missile has a range of 2,400 km"
 * gives the Arrow 2 nothing. The one spoken of is "it" or "the missile" there, so no rule that looks
 * for another name sees it. Folded text; it only holds a figure, and only one it finds in the text.
 */
export function onlyYardstick(
  passage: string,
  figure: string,
  ownNames: readonly string[],
): boolean {
  const digits = figureDigits(figure);
  // A text value ("GPS") is looked for as it is written.
  const places = digits
    ? [...passage.matchAll(looseFigure(digits))].map((m) => m.index)
    : [passage.indexOf(figure)].filter((at) => figure && at >= 0);
  if (!places.length) return false;
  const ws = [...passage.matchAll(WORD)].map((m) => ({ text: m[0], at: m.index }));
  const isOwn = (from: number, to: number) => {
    const last = ws[Math.min(to, ws.length) - 1];
    if (!last || from >= ws.length || to <= from) return false;
    const span = passage.slice(ws[from]!.at, last.at + last.text.length);
    return ownNames.some((n) => mentionsName(span, n));
  };
  /** Stretches whose figures are this system's after all. */
  const itsOwn: [number, number][] = [];
  let named = 0;
  for (let i = 0; i < ws.length; i++) {
    const n = [1, 2, 3, 4].find((k) => isOwn(i, i + k) && !isOwn(i + 1, i + k));
    if (!n) continue;
    if (++named > MAX_YARDSTICKS) return false;
    const from = ws[i]!.at;
    const last = ws[Math.min(i + n, ws.length) - 1]!;
    const nameEnd = last.at + last.text.replace(/['’]s$/u, "").length;
    const noun = NAME_NOUN.exec(passage.slice(nameEnd, nameEnd + 24))?.[0] ?? "";
    const to = nameEnd + noun.length;
    const start = Math.max(0, from - YARDSTICK_REACH);
    const before = passage.slice(start, from);
    const given = GIVEN_FOR.exec(before);
    if (!given && !MEASURED_AGAINST.test(before)) return false;
    const after = passage.slice(to, to + 100);
    if (GOES_ON.test(after)) return false;
    if (given) itsOwn.push([start + given.index, from]);
    const own = OWN_AFTER.exec(after);
    if (own) itsOwn.push([to, to + own[0].length]);
  }
  return named > 0 && !places.some((at) => itsOwn.some(([a, b]) => at >= a && at < b));
}

/** The digits however they are grouped: "2000" is "2,000", "2 000" and "2.000". Not in "12,000". */
const looseFigure = (digits: string) => {
  const parts = digits.replace(/[.,\s](?=\d{3}(?!\d))/g, "");
  const grouped = /^\d{4,}$/.test(parts)
    ? parts.replace(/\B(?=(?:\d{3})+$)/g, "[.,\\s]?")
    : parts.replace(/[.,]/g, "[.,]");
  return new RegExp(`(?<![\\d.,\\p{L}]|\\p{L}-)${grouped}(?!\\d|[.,]\\d)`, "gu");
};
