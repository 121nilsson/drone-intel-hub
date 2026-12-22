/**
 * Place names reduced to a key that survives how a report writes them: case endings in Russian and
 * Ukrainian ("Києва", "в Макеевке"), the і/о and і/е change of a closed syllable ("Харків",
 * "Харкова"), apostrophes, accents and doubled letters. Two different places can share a key; the
 * lookup decides between them, and a tie is not placed.
 */

const CYRILLIC = /\p{Script=Cyrillic}/u;
/** Case endings of a noun or an adjective, longest first. Three letters of the name must remain. */
const ENDING =
  /(?:иями|ями|ами|ого|его|ому|ему|ими|ыми|іми|ій|ой|ей|ий|ый|ою|ею|ья|ье|ью|ьи|ьем|ая|яя|ое|ее|ые|ие|ую|юю|их|ых|іх|ом|ем|ам|ям|ах|ях|ою|[аяоеєуюиыіїьй])$/u;
const VOWEL = /[аеєиіїоуыэюя]/u;

export const foldName = (s: string): string =>
  s
    .replace(/&#\d+;|&\w+;/g, "'")
    .normalize("NFD")
    // The breve and the diaeresis are letters in Cyrillic (й, ї, ё); everything else is an accent.
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/['’ʼ`"«»“”„]/g, "")
    .replace(/[-–—\s]+/g, " ")
    .trim();

function stem(word: string): string {
  if (!CYRILLIC.test(word)) return word.replace(/(.)\1/g, "$1");
  let w = word.replace(/ь(?=\p{L})/gu, "");
  // "Уфа", "в Уфе": too short to lose a letter.
  if (w.length === 3) return w.replace(/[аеуыіи]$/u, "*");
  for (let i = 0; i < 2; i++) {
    const cut = w.replace(ENDING, "");
    if (cut.length < 3 || cut === w || (i > 0 && !VOWEL.test(w.at(-1)!))) break;
    w = cut;
  }
  w = w.replace(/(\p{L})\1/gu, "$1");
  // The vowel of a last closed syllable changes with the case, and between the two languages.
  return w.replace(/[іїоеєиы]([^аеєиіїоуыэюя]{1,2})$/u, "*$1").replace(/[ії]/g, "и");
}

/** "Дніпропетровщина", "Донеччину": the region, as its adjective. */
function regionNoun(word: string): string | undefined {
  const m = /^(\p{L}{3,})(щин|ччин)(?:а|и|і|у|ою|ы|е|ой)$/u.exec(word);
  if (!m) return undefined;
  return m[2] === "ччин" ? `${m[1]}цьк` : /[сц]ь?к?$/u.test(m[1]!) ? m[1] : `${m[1]}ськ`;
}

/** Words that name the kind of region and not the region. */
const REGION_WORD =
  /^(?:обл|республ[иі]к\p{L}*|respublika|republics?|oblasts?|regions?|provinces?|krai|kray|governorates?|raions?|districts?|област\p{L}*|кра[йяюе]\p{L}*|регион\p{L}*|рег[іи]он\p{L}*|провинц\p{L}*|пров[іи]нц\p{L}*|район\p{L}*)$/u;

/** A district of a region or of a city, not a region. */
export const isDistrictWord = (word: string): boolean => /^(?:raion|district|район)/u.test(word);

export const isRegionWord = (word: string): boolean => REGION_WORD.test(word);

/**
 * The key of a Ukrainian locative, whose last consonant changes: "у Таганрозі", "в Авдіївці". Tried
 * when the name as written is no place, because "у Вінниці" ends the same way and does not change.
 */
export function locativeKey(name: string): string | undefined {
  const back = foldName(name)
    .split(" ")
    .map((w) => w.replace(/(\p{L}{2})([зцс])і$/u, (_, a: string, c: string) => a + LOCATIVE[c]))
    .join(" ");
  return back === foldName(name) ? undefined : placeKey(back);
}
const LOCATIVE: Record<string, string> = { з: "г", ц: "к", с: "х" };

/** The key of a name of one or more words, without its words for "region" and "district". */
export function placeKey(name: string): string {
  return foldName(name)
    .split(" ")
    .filter((w) => w && !REGION_WORD.test(w))
    .map((w) => stem(regionNoun(w) ?? w))
    .join(" ");
}
