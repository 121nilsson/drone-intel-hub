/**
 * Spelling-insensitive keys for system names, so the same system matches across scripts and
 * romanisations: "Ланцет-3" / "Lancet-3", "Герань-2" / "Geran-2", "Шахед" / "Shahed",
 * "Мавик" / "Mavic", "Баба Яга" / "Baba Yaga".
 *
 * Used for MATCHING only (mentions, collisions, duplicate suggestions), never for display or
 * storage: the folding is lossy on purpose, and the catalog keeps every spelling as an alias.
 */

/** Russian and Ukrainian letters to Latin, close to the romanisations OSINT sources use. */
const CYRILLIC: Record<string, string> = {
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
  й: "i",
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
  ю: "iu",
  я: "ia",
};

/** "II", "III" and "IIA" standing alone: the count of strokes is the number, not a doubled letter. */
const STROKES = /(?<![a-z\d])(i{2,3})([ab]?)(?![a-z\d])/g;

/**
 * Lowercased, transliterated, and folded so romanisation choices agree: c/k, ts/c, kh/h, y/i,
 * w/v, ph/f, and doubled letters, except the strokes of a Roman numeral: "Wing Loong II" and
 * "Wing Loong III" folded to one name, and each took the other's figures. Punctuation and spacing
 * are kept as single spaces, so callers can still look for a name on word boundaries.
 */
export function phoneticText(s: string): string {
  let t = "";
  for (const ch of s.normalize("NFKC").toLowerCase()) t += CYRILLIC[ch] ?? ch;
  return (
    t
      .replace(/ts|tz/g, "s")
      .replace(/c(?=[eiy])/g, "s")
      .replace(/ck|c|q/g, "k")
      .replace(/kh|h/g, "h")
      .replace(/ph/g, "f")
      .replace(/w/g, "v")
      .replace(/x/g, "ks")
      .replace(/[yj]/g, "i")
      // Held as a private-use character while doubled letters fold.
      .replace(
        STROKES,
        (_, strokes: string, variant: string) => "\uE000".repeat(strokes.length) + variant,
      )
      .replace(/([a-z])\1+/g, "$1")
      .replace(/\uE000/g, "i")
      // Everything that is not a letter or digit separates words.
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
  );
}

/**
 * One compact key per name: phoneticText without separators ("Shahed-136" = "Шахед 136"). A final
 * vowel after a stem of three or more letters is dropped, since English spellings often add or
 * swap one ("Vampire" / "Вампир", "Molniya" / "Молния"). Used only to decide matches and
 * collisions, where a rare false match sends a name to review rather than losing anything.
 */
export function phoneticKey(s: string): string {
  return phoneticText(s)
    .replace(/ /g, "")
    .replace(/([a-z]{3,})[aeiou]$/, "$1");
}

/**
 * Roman numerals that cannot be mistaken for a letter or a word. I, V and X alone are left out
 * on purpose: "Katran X" is a letter, not "Katran 10". Upper case only, since "vi" and "ii" are
 * words and letters in lower case.
 */
const NUMERALS: Record<string, number> = {
  II: 2,
  III: 3,
  IV: 4,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  XI: 11,
  XII: 12,
  XIII: 13,
  XIV: 14,
  XV: 15,
  XVI: 16,
  XVII: 17,
  XVIII: 18,
  XIX: 19,
  XX: 20,
};

/** The last token, after a stem and a hyphen, a space or "Mk": "Geran IV", "Geran-Mk-IV". */
const TRAILING_NUMERAL = new RegExp(
  `^(.+?)(?:[\\s-]+(?:[Mm][Kk]\\.?[\\s-]*)?|[\\s-]*[Mm][Kk]\\.?[\\s-]*)(${Object.keys(NUMERALS).join("|")})$`,
  "u",
);

/**
 * A name that ends in one of those numerals as its last token, after a stem of at least three
 * letters, read as the number: "Geran IV" is stem "Geran", number 4. Undefined for any other name.
 */
export function trailingNumeral(name: string): { stem: string; number: number } | undefined {
  const m = TRAILING_NUMERAL.exec(name.trim());
  if (!m) return undefined;
  const stem = m[1]!;
  if ((stem.match(/\p{L}/gu) ?? []).length < 3) return undefined;
  return { stem, number: NUMERALS[m[2]!]! };
}

/**
 * phoneticKey, with a trailing Roman numeral read as its digits, so "Geran IV" and "Geran-4" share
 * a key. For matching a name against the catalogue's own names (the Queue's standings, intake
 * collisions, resolving a detected name) and nowhere else: it is not phoneticKey, so the merge
 * gate and the duplicate suggestions, which read phoneticKey, are untouched.
 */
export function numeralKey(name: string): string {
  const t = trailingNumeral(name);
  return phoneticKey(t ? `${t.stem} ${t.number}` : name);
}

/**
 * The folded form of the last text searched. A post is checked against every catalog name in a
 * row, so without this the same few kilobytes would be folded thousands of times per post.
 */
let lastText = "";
let lastHay = "";

/**
 * How one name is looked for, folded once. A name is checked against every post (and, by the
 * verifier, against every sentence of every claim), so folding it per call dominated the cost.
 */
interface PhoneticNeedle {
  /** ` needle ` as it must occur in the folded text; undefined for a key too short to match. */
  exact?: string;
  /** The plural form a designation with a variant letter may also take ("F-35As"). */
  plural?: string;
  /** Case endings after a name that ends in a letter ("Ланцетом"). */
  inflected?: RegExp;
  /** A substring every inflected match contains, tested first because it is far cheaper. */
  stem?: string;
}

const needles = new Map<string, PhoneticNeedle>();

/**
 * Russian and Ukrainian noun endings as phoneticText folds them (я → ia, ю → iu, ы/и/і → i,
 * х → h), appended to a name's stem: Ланцет-ом, Шахед-ы, Геран-ью, Контр-ою. Longest first, so
 * the alternation prefers the whole ending. Plus the English plural ("Shaheds", "Gerans").
 */
const CASE_ENDINGS = [
  "iami",
  "ami",
  "oiu",
  "eiu",
  "iam",
  "iah",
  "ovi",
  "evi",
  "om",
  "em",
  "oi",
  "ei",
  "am",
  "ah",
  "ov",
  "ev",
  "iv",
  "ia",
  "iu",
  "es",
  "a",
  "u",
  "i",
  "e",
  "o",
  "s",
  // The bare stem: "Нептун" for Neptune, "Вампір" for Vampire, genitive "Комет", "Фурії".
  "",
];

function needleFor(name: string): PhoneticNeedle {
  const cached = needles.get(name);
  if (cached) return cached;
  const needle = phoneticText(name);
  let out: PhoneticNeedle = {};
  // Very short keys ("ka", "s3") match everywhere once folded.
  if (needle.replace(/ /g, "").length >= 4) {
    out = { exact: ` ${needle} ` };
    // A designation's variant letter is identity, not a case ending: "F-35A" must not match
    // "F-35", "F-35B" or "F-35C", the way "Lancet-3" must not match "Lancet-3M" below. Only an
    // English plural is allowed ("F-35As").
    if (/\d[a-z]{1,2}$/.test(needle)) out.plural = ` ${needle}s `;
    // Russian and Ukrainian inflect names ("Шахеды", "Ланцетом", "Герани"): allow a case ending
    // after a name that ends in a letter, and the English plural ("Gerans"). Not after a digit -
    // "Lancet-3" must not match "Lancet-3M", which is a different variant.
    //
    // Only real endings: "any four letters" read "in contrast" and "контракт" (contract) as
    // Contra, and filed claims from unrelated posts under it.
    // A numeral takes no ending either: "Wing Loong II" less its last vowel is Wing Loong I.
    else if (/[a-z]$/.test(needle) && needle.length >= 5 && !/ i{1,3}[ab]?$/.test(needle)) {
      const stem = needle.replace(/[aeiou]$/, "");
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out.inflected = new RegExp(
        ` (?:${esc(stem)}(?:${CASE_ENDINGS.join("|")})|${esc(needle)}e?s) `,
      );
      out.stem = ` ${stem}`;
    }
  }
  needles.set(name, out);
  return out;
}

/**
 * A Cyrillic word joined to a number by a hyphen: "Герани-5", "Шахеда-136". Only the hyphen makes
 * the number part of the name; "Герани 5 ноября" is a date.
 */
const NUMBERED = /(?<![\p{L}\p{N}-])(\p{Script=Cyrillic}{4,})[-‐‑](?=\p{N})/gu;

interface NumberedNeedle {
  /** The word before the number, in any case form, folded. */
  word: RegExp;
  /** The number and all that follows it in the name, folded: "5", "5k", "17 starlink". */
  rest: string;
  /** The digits `rest` starts with, which the text's names are grouped by. */
  digits: string;
}

const numberedNeedles = new Map<string, NumberedNeedle | null>();

function numberedNeedle(name: string): NumberedNeedle | null {
  const cached = numberedNeedles.get(name);
  if (cached !== undefined) return cached;
  // Folded, the word is letters only, so it needs no escaping.
  const m = /^([a-z]{4,}) ((\d+).*)$/.exec(phoneticText(name));
  const out = m
    ? {
        word: new RegExp(`^${m[1]!.replace(/[aeiou]$/, "")}(?:${CASE_ENDINGS.join("|")})$`),
        rest: m[2]!,
        digits: m[3]!,
      }
    : null;
  numberedNeedles.set(name, out);
  return out;
}

interface NumberedWord {
  word: string;
  /** What follows the hyphen, folded and closed with a space. */
  tail: string;
  /** The same as the text writes it, and the word with its hyphen before it. */
  rawTail: string;
  rawWord: string;
}

/** The numbered Cyrillic words of the last text searched by their digits, folded once per text. */
let lastNumberedText = "";
let lastNumbered = new Map<string, NumberedWord[]>();

function numberedIn(text: string) {
  if (text === lastNumberedText) return lastNumbered;
  lastNumberedText = text;
  lastNumbered = new Map();
  for (const m of text.matchAll(NUMBERED)) {
    const from = m.index + m[0].length;
    const rawTail = text.slice(from, from + 60);
    const tail = `${phoneticText(rawTail)} `;
    const digits = /^\d+/.exec(tail)?.[0];
    if (!digits) continue;
    const found = { word: phoneticText(m[1]!), tail, rawTail, rawWord: m[0] };
    const same = lastNumbered.get(digits);
    if (same) same.push(found);
    else lastNumbered.set(digits, [found]);
  }
  return lastNumbered;
}

/**
 * Goes on as a longer designation: "Герани-5-К", "Герани-5.1", "Герани-5/6", "Герани-5 К",
 * "Пташки-17 Starlink". The verifier reads folded text, so case cannot tell a variant letter from
 * a one-letter word: those that are words stand, except "к", which is a variant too often.
 */
const GOES_ON =
  /^(?:[-‐‑][\p{L}\p{N}]|[-‐‑–—/.,]\p{N}|\s["«“„]?(?:(?![висуоаяізй](?!\p{L}))\p{L}(?!\p{L})|[a-z]{2}))/iu;

/** The start of `rawTail` that folds to `rest` and ends there, or nothing. */
function wholeRest(rawTail: string, rest: string): string | undefined {
  for (let end = rest.replace(/ /g, "").length; end <= rawTail.length; end++) {
    const next = rawTail.slice(end);
    if (/^[\p{L}\p{N}\p{M}]/u.test(next)) continue;
    if (phoneticText(rawTail.slice(0, end)) !== rest) continue;
    return GOES_ON.test(next) ? undefined : rawTail.slice(0, end);
  }
  return undefined;
}

/**
 * Where a numbered name stands with its word in another case ("Герани-5" for "Geran-5"), each as
 * the text writes the whole name. The number and what follows it must agree whole: "Герани-5К" is
 * not Geran-5.
 */
export function inflectedNumbered(text: string, name: string): string[] {
  const all = numberedIn(text);
  if (!all.size) return [];
  const needle = numberedNeedle(name);
  if (!needle) return [];
  const out: string[] = [];
  for (const n of all.get(needle.digits) ?? []) {
    if (!n.tail.startsWith(`${needle.rest} `) || !needle.word.test(n.word)) continue;
    const rest = wholeRest(n.rawTail, needle.rest);
    if (rest !== undefined) out.push(n.rawWord + rest);
  }
  return out;
}

/** True when `name` appears in `text` as whole words, in any of the spellings above. */
export function mentionsPhonetic(text: string, name: string): boolean {
  const { exact, plural, inflected, stem } = needleFor(name);
  if (!exact) return false;
  if (text !== lastText) {
    lastText = text;
    lastHay = ` ${phoneticText(text)} `;
  }
  const hay = lastHay;
  if (hay.includes(exact)) return true;
  if (inflectedNumbered(text, name).length) return true;
  if (plural) return hay.includes(plural);
  return inflected && stem && hay.includes(stem) ? inflected.test(hay) : false;
}

/** The lowercased form of the last text searched, for the substring pre-check in mentions(). */
let lastExactText = "";
let lastExactLower = "";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What stands before and after a whole name. One pattern for all names: compiling one per name, */
/** with these classes, took most of the time of a pass over the catalogue. */
const JOINS_BEFORE = /[\p{L}\p{N}-]$/u;
const JOINS_AFTER = /^(?:[\p{L}\p{N}]|-\p{N})/u;

/** Exact token-boundary match: "Geran-2" never matches inside "Geran-5" or "Geran-25". */
export function mentions(text: string, name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 2) return false;
  // A name absent as a plain substring cannot match on token boundaries either; checking that
  // first skips the regex for nearly every name of a catalog scanned against one text.
  if (text !== lastExactText) {
    lastExactText = text;
    lastExactLower = text.toLowerCase();
  }
  const lower = trimmed.toLowerCase();
  let at = lastExactLower.indexOf(lower);
  if (at < 0) return false;
  // Where lower case is longer than the letter it came from ("İ"), places in it are not the text's.
  if (lastExactLower.length !== text.length || lower.length !== trimmed.length)
    return new RegExp(
      `(?<![\\p{L}\\p{N}-])${escapeRe(trimmed)}(?![\\p{L}\\p{N}]|-\\p{N})`,
      "iu",
    ).test(text);
  for (; at >= 0; at = lastExactLower.indexOf(lower, at + 1)) {
    const end = at + lower.length;
    // Two units on each side: a letter outside the basic plane takes both.
    if (
      !JOINS_BEFORE.test(text.slice(Math.max(0, at - 2), at)) &&
      !JOINS_AFTER.test(text.slice(end, end + 3))
    )
      return true;
  }
  return false;
}

/**
 * mentions(), or the same name in another script or romanisation ("Ланцетом" for Lancet). The one
 * definition of "this text names that system", shared by the extractor and the verifier so the
 * two can never disagree about identity.
 */
export function mentionsName(text: string, name: string): boolean {
  return mentions(text, name) || mentionsPhonetic(text, name);
}

/**
 * URL-safe id stem for a system name, readable in any script this catalogue meets:
 * "СЁМАБОТ" is "semabot", "Калитка-КА" is "kalitka-ka". Names with no Latin or Cyrillic letters
 * (a CJK name) fall back to "system", so an id never starts with a bare hyphen.
 */
export function systemSlug(name: string): string {
  let t = "";
  for (const ch of name.normalize("NFKC").toLowerCase()) t += CYRILLIC[ch] ?? ch;
  return (
    t
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "system"
  );
}
