import { canonicalId, catalogueView } from "./identity-group";
import { phoneticText } from "./name-key";
import type { Drone, NameOf } from "./types";

/**
 * The name an entry is shown by: its own when that is written in Latin letters, else a Latin spelling
 * worked out here, with the original beside it. For pages only. `Drone.name` is what an entry is
 * matched, verified and merged on, and a Latin spelling there would let the verifier and the merge gate
 * pass what they hold today, so nothing that matches, checks or stores may read this
 * (src/test/system-label.test.ts keeps the import out of them).
 */
export interface SystemLabel {
  /** The name to show. */
  shown: string;
  /** The Cyrillic spelling to show beside it, where that says something the shown name does not. */
  original?: string;
  /** For a place that holds text only: `shown`, with the stored name when another entry is shown alike. */
  text: string;
}

const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;
const WORD = /\p{L}+(?:['’ʼ]\p{L}+)*/gu;

/** Words that say what kind of thing the name is of. A closing bracket with nothing else is left out. */
const CLASS_WORDS: ReadonlySet<string> = new Set([
  "бпла",
  "бла",
  "дрон",
  "ракета",
  "реб",
  "комплекс",
  "платформа",
  "робототехнічна",
  "робототехническая",
  "летательный",
  "аппарат",
]);

/**
 * Words the letters cannot give: a loanword, a class word, or a name whose usual Latin spelling is
 * another. A name is never translated: "Молния" is Molniya and not Lightning.
 */
const WORDS: ReadonlyMap<string, string> = new Map([
  ["сикер", "Seeker"],
  ["бпла", "UAV"],
  ["циркон", "Zircon"],
  ["зум", "Zoom"],
  ["голиаф", "Goliath"],
  ["глайдер", "Glider"],
  ["антихорнет", "Antihornet"],
  ["аякс", "Ajax"],
  ["инспектор", "Inspector"],
  // The Chinese Yunying, by way of its Russian spelling.
  ["юньин", "Yunying"],
  // Entries stored misspelt or in another case than the name's own: Буковель, Мавик, Баба-Яга.
  ["букавель", "Bukovel"],
  ["мавиках", "Mavic"],
  ["бабы", "Baba"],
  ["яги", "Yaga"],
  ["грім", "Hrim"],
  // Ukrainian words without a letter that Russian lacks, so the table reads their и as Russian.
  ["тризуб", "Tryzub"],
  ["хижак", "Khyzhak"],
]);

/** Cyrillic letters that are drawn as a Latin one. */
const LOOK_ALIKE: Readonly<Record<string, string>> = {
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  У: "Y",
  Х: "X",
  І: "I",
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
};

const LETTERS: Readonly<Record<string, string>> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  ґ: "g",
  д: "d",
  е: "e",
  ё: "e",
  є: "e",
  ж: "zh",
  з: "z",
  и: "i",
  і: "i",
  ї: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ў: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();
const lettersOf = (s: string) => s.match(/\p{L}/gu) ?? [];

/** One word by the letter table. Case follows the original: ПМУ is PMU, a single Х is Kh. */
function romanised(word: string, ukrainian: boolean): string {
  const letters = lettersOf(word);
  const capitals = letters.length > 1 && isUpper(word);
  // An adjective's ending is one letter in the usual spelling: Грозный is Grozny, Віщий Vishchyi.
  const ending = letters.length > 3 ? /[иы]й$/iu.exec(word) : null;
  const stem = ending ? word.slice(0, ending.index) : word;
  let out = "";
  let before = "";
  for (const letter of lettersOf(stem)) {
    const low = letter.toLowerCase();
    // A sign before е is heard: Курьер is Kuryer.
    const heard = low === "е" && (before === "ь" || before === "ъ");
    const latin = heard ? "ye" : ukrainian && low === "и" ? "y" : (LETTERS[low] ?? letter);
    before = low;
    out += letter === low ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
  }
  if (ending) out += ukrainian ? "yi" : "y";
  return capitals ? out.toUpperCase() : out;
}

/** A spelling from the list or the catalogue in the case the word was written in. */
function inCaseOf(word: string, spelling: string): string {
  if (lettersOf(word).length > 1 && isUpper(word)) return spelling.toUpperCase();
  return isUpper(word.charAt(0)) ? spelling.charAt(0).toUpperCase() + spelling.slice(1) : spelling;
}

const isUkrainian = (name: string) => /[іїєґ]/iu.test(name);

/** Latin spellings of a word that entries hold beside the Cyrillic one, by `phoneticText`. */
type Spellings = ReadonlyMap<string, ReadonlyMap<string, number>>;

/** Shorter words are designations, and two of them sound alike by chance. */
const MIN_PAIR_LETTERS = 3;

function spellingsOf(view: readonly Drone[]): Spellings {
  const out = new Map<string, Map<string, number>>();
  for (const d of view) {
    const cyrillic = new Set<string>();
    const latin = new Map<string, string>();
    for (const name of [d.name, d.cyrillic, ...d.aliases, d.reference?.title])
      for (const word of name?.normalize("NFC").match(WORD) ?? []) {
        if (lettersOf(word).length < MIN_PAIR_LETTERS) continue;
        if (!CYRILLIC.test(word)) latin.set(word.toLowerCase(), phoneticText(word));
        else if (!LATIN.test(word)) cyrillic.add(phoneticText(word));
      }
    for (const [spelling, key] of latin) {
      if (!cyrillic.has(key)) continue;
      const held = out.get(key) ?? new Map<string, number>();
      out.set(key, held.set(spelling, (held.get(spelling) ?? 0) + 1));
    }
  }
  return out;
}

/** The spelling most entries hold, then the table's, then the shorter, then the first by letter. */
function heldSpelling(word: string, table: string, spellings: Spellings): string | undefined {
  if (lettersOf(word).length < MIN_PAIR_LETTERS) return undefined;
  const own = table.toLowerCase();
  return [...(spellings.get(phoneticText(word)) ?? [])].sort(
    ([a, n], [b, m]) =>
      m - n ||
      Number(b === own) - Number(a === own) ||
      a.length - b.length ||
      (a < b ? -1 : a > b ? 1 : 0),
  )[0]?.[0];
}

function withoutClassBracket(name: string): string {
  const bracket = /\s*\(([^()]*)\)\s*$/u.exec(name);
  if (!bracket || /\d/.test(bracket[1]!)) return name;
  const words = bracket[1]!.match(WORD) ?? [];
  const rest = name.slice(0, bracket.index);
  return words.length && words.every((w) => CLASS_WORDS.has(w.toLowerCase())) && rest.trim()
    ? rest
    : name;
}

/** Where a designation is written in Cyrillic: a short С of theirs is an S and not a C. */
const CYRILLIC_ORIGINS: ReadonlySet<string> = new Set([
  "RU",
  "UA",
  "BY",
  "SU",
  "BG",
  "RS",
  "MK",
  "KZ",
  "KG",
  "MN",
]);

const latinLetters = (word: string) => [...word].map((c) => LOOK_ALIKE[c] ?? c).join("");

/** Whether every Cyrillic letter in the text is one that is drawn as a Latin letter. */
const onlyLookAlikes = (text: string) =>
  lettersOf(text).every((c) => !CYRILLIC.test(c) || c in LOOK_ALIKE);

/** Whether a word is a Latin designation typed on a Cyrillic keyboard: the Х in "Skydio Х10". */
function isMistyped(word: string, name: string, at: number, origin: string): boolean {
  if (!onlyLookAlikes(word)) return false;
  if (LATIN.test(word)) return true;
  // A designation is typed in capitals: the "Су" of "Су-57" is Sukhoi whoever flies it.
  if (word !== word.toUpperCase()) return false;
  // A name with a letter only Cyrillic has is a Cyrillic name throughout: "2С14 «Жало-С»".
  if (lettersOf(word).length > 2 || !onlyLookAlikes(name)) return false;
  const known = origin && origin !== "??";
  if (known) return !CYRILLIC_ORIGINS.has(origin.toUpperCase());
  // "С-300 PMU" and "АН-2 Antonov" open with a Soviet designation; "Skydio Х10" does not.
  return LATIN.test(name) && !(at === 0 && /^-\d/.test(name.slice(word.length)));
}

function shownName(d: Pick<Drone, "name" | "origin">, spellings: Spellings): string {
  if (!CYRILLIC.test(d.name)) return d.name;
  const name = withoutClassBracket(d.name.normalize("NFC"));
  const ukrainian = isUkrainian(name);
  return name.replace(WORD, (word, at: number) => {
    if (!CYRILLIC.test(word)) return word;
    if (isMistyped(word, name, at, d.origin)) return latinLetters(word);
    const listed = WORDS.get(word.toLowerCase());
    if (listed) return inCaseOf(word, listed);
    const table = romanised(word, ukrainian);
    const held = heldSpelling(word, table, spellings);
    return held ? inCaseOf(word, held) : table;
  });
}

const cache = new WeakMap<readonly Drone[], ReadonlyMap<string, SystemLabel>>();

/**
 * The label of every stored entry by id, from the stored list. An entry merged into another has the
 * label of the one it answers to. Computed once per list, as `catalogueView` is.
 */
export function systemLabels(stored: readonly Drone[]): ReadonlyMap<string, SystemLabel> {
  const hit = cache.get(stored);
  if (hit) return hit;
  const view = catalogueView(stored);
  const spellings = spellingsOf(view);
  const shown = new Map(view.map((d) => [d.id, shownName(d, spellings)]));
  const times = new Map<string, number>();
  for (const s of shown.values()) times.set(s.toLowerCase(), (times.get(s.toLowerCase()) ?? 0) + 1);
  const label = (d: Drone): SystemLabel => {
    const name = shown.get(d.id) ?? shownName(d, spellings);
    // "А-03 Nart" is half Latin already, and its Cyrillic spelling is kept beside it: "А-03 «Нарт»".
    const whole = CYRILLIC.test(d.name) && !LATIN.test(d.name);
    const original = whole ? d.name : d.cyrillic || (CYRILLIC.test(d.name) ? d.name : undefined);
    const alike = (times.get(name.toLowerCase()) ?? 0) > 1 && d.name !== name;
    return {
      shown: name,
      // "Matrice 4Т" beside "Matrice 4T" would read as a mistake: the letters are drawn the same.
      ...(original && latinLetters(original) !== name ? { original } : {}),
      text: alike ? `${name} (${d.name})` : name,
    };
  };
  const out = new Map(view.map((d) => [d.id, label(d)]));
  const byId = new Map(stored.map((d) => [d.id, d]));
  for (const d of stored)
    if (!out.has(d.id)) out.set(d.id, out.get(canonicalId(d.id, byId)) ?? label(d));
  cache.set(stored, out);
  return out;
}

/** What a page asks the labels: each answer for an entry, or for the id and name something keeps of one. */
export interface SystemNames {
  /** The name to show. */
  of: NameOf;
  /** The name for a place that holds text only, where two entries shown alike must differ. */
  text: NameOf;
  /** The Cyrillic spelling to show beside it, if any. */
  original: (id: string) => string | undefined;
}

const named = new WeakMap<readonly Drone[], SystemNames>();

/** The labels of a stored list, as pages ask for them; the same object until the list changes. */
export function systemNames(stored: readonly Drone[]): SystemNames {
  const hit = named.get(stored);
  if (hit) return hit;
  const labels = systemLabels(stored);
  const names: SystemNames = {
    of: (d) => labels.get(d.id)?.shown ?? d.name,
    text: (d) => labels.get(d.id)?.text ?? d.name,
    original: (id) => labels.get(id)?.original,
  };
  named.set(stored, names);
  return names;
}
