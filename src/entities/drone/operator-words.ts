import { phoneticText } from "./name-key";

/**
 * Whether a post's own words say that one side of the war has a system: "Ukrainian MiG-29",
 * "используемая украинской армией РЛС П-18", "«Град» ВСУ", "Vampire drones used by Russian forces".
 *
 * It knows some wordings and not others, and it takes some for more than they say ("Ukraine faces
 * new Geran-5 drones"). So it only ever leaves an operator alone (operator-audit.ts): no answer of
 * it is a reason to take one out.
 *
 * Read on the folded text (name-key.ts), where every script and spelling is one, so the words below
 * are written the way that folds them: "intercepted" is "intersepted", "российский" is "rosiski".
 */
const SIDE: Readonly<Record<string, RegExp>> = {
  UA: /^(?:ukrain|vsu$|zsu$|afu$)/,
  RU: /^(?:rusia|rosi|rusk|rf$)/,
};
/** The side's forces by name alone, which after a system's name say whose it is: "«Град» ВСУ". */
const FORCES: Readonly<Record<string, RegExp>> = {
  UA: /^(?:vsu|zsu)(?: |$)/,
  RU: /^(?:vs )?rf(?: |$)/,
};
/** Between a side and a name, what makes the side the one that fought it and not its user. */
const AGAINST =
  /^(?:intersept|shot|shoot|dovn|destroi|destru|hit|strik|struk|kil|neutrali|repel|atak|target|zbi|sbi|znish|unih|uraz|vraz|poraz|pereh|(?:against|over|from|proti|protiv|vid|nad|ot)$)/;
/** Having and using, with the side before the verb: "ВСУ применяют трофейные «Молнии»". */
const USES =
  /^(?:use|using|operat|field|emploi|flies|fli|flev|equip|reseiv|zastosov|vikorist|ispolz|primen|ekspluat|ozbro|vooruzh)/;
const USED_BY = /^(?:used|operated|fielded|flovn)$/;

/** How many words may stand between the side, or its verb, and the name. */
const REACH = 5;

const wordsOf = (s: string) => phoneticText(s).split(" ").filter(Boolean);

/** A word of a name, in any case it is inflected to: "Молнии", "Геранью-5". Numbers are exact. */
function sameWord(part: string, word: string): boolean {
  if (!/^[a-z]{4,}$/.test(part)) return word === part;
  const stem = part.replace(/[aeiou]{1,2}$/, "");
  return word.startsWith(stem.length >= 3 ? stem : part) && word.length - stem.length <= 4;
}

/** Where a name stands in the words: its first index and the one after its last. */
const placesOf = (name: readonly string[], words: readonly string[]) =>
  words.flatMap((_, from) =>
    name.every((part, i) => sameWord(part, words[from + i] ?? ""))
      ? [{ from, to: from + name.length }]
      : [],
  );

const lastWhere = (words: readonly string[], is: (w: string) => boolean) =>
  words.reduce((last, w, i) => (is(w) ? i : last), -1);

export function saysSideHas(text: string, names: readonly string[], side: string): boolean {
  const mark = SIDE[side];
  const forces = FORCES[side];
  if (!mark || !forces) return false;
  const others = Object.entries(SIDE).flatMap(([code, re]) => (code === side ? [] : [re]));
  const barred = (w: string) => AGAINST.test(w) || others.some((re) => re.test(w));
  const folded = [...new Set(names.map((n) => wordsOf(n).join(" ")))]
    .filter((n) => n.length >= 3)
    .map((n) => n.split(" "));
  return text.split(/[.;:!?()\n…]|\s[-–—]\s/u).some((sentence) => {
    const words = wordsOf(sentence);
    return folded
      .flatMap((name) => placesOf(name, words))
      .some(({ from, to }) => {
        const near = words.slice(Math.max(0, from - REACH - 1), from);
        const at = lastWhere(near, (w) => mark.test(w));
        if (at >= 0 && !near.slice(at + 1).some(barred)) return true;
        const verb = lastWhere(near, (w) => USES.test(w));
        if (
          verb >= 0 &&
          !near.slice(verb + 1).some(barred) &&
          words.slice(0, from - near.length + verb).some((w) => mark.test(w))
        )
          return true;
        const after = words.slice(to, to + REACH + 1);
        if (forces.test(after.join(" "))) return true;
        const by = after.findIndex((w, i) => USED_BY.test(w) && after[i + 1] === "bi");
        return by >= 0 && after.slice(by + 2).some((w) => mark.test(w));
      });
  });
}
