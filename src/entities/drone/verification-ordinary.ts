import { catalogNames } from "./catalog-names";
import { mentionsName } from "./name-key";
import type { Drone } from "./types";

/** One word of letters. A name with a digit, a hyphen or a second word is never a common noun. */
const SINGLE_WORD = /^\p{L}+$/u;

/** A word written in lower case throughout, not in quotes: "«шахедами»" is a name in small letters. */
const LOWER_WORD =
  /(?<![\p{L}\p{N}«"“„'‘’-])\p{Ll}+(?:[-‐‑]\p{Ll}+)*(?![\p{L}\p{N}]|[-‐‑][\p{Lu}\p{N}])/gu;

const CYRILLIC = /\p{Script=Cyrillic}/u;

const NONE: ReadonlySet<string> = new Set();
const cache = new WeakMap<readonly Drone[], Map<string, ReadonlySet<string>>>();
const MAX_TEXTS = 2000;

/**
 * Catalogue names this post uses only as ordinary words: "power" for POWER, "ahead" for AHEAD,
 * Ukrainian "один" for ODIN, "калібру" for Kalibr. Name matching folds case and script, so each of
 * these read as a second system in the sentence and held or refused a claim that names one.
 *
 * Only the capital letters of the post itself can tell them apart, so this reads the raw text. A
 * name counts as ordinary when it is a single word and every place it matches is in lower case;
 * one capitalised use anywhere makes it a name in the whole post. Cyrillic writers do put a system
 * in lower case ("шахеди", "ланцети"), so a name stored in Cyrillic keeps its lower-case matches in
 * that script: what is dropped is a match that also had to change script or that English writes as
 * a common noun.
 */
export function ordinaryNames(
  text: string | undefined,
  catalog: readonly Drone[],
): ReadonlySet<string> {
  if (!text) return NONE;
  let byText = cache.get(catalog);
  if (!byText) cache.set(catalog, (byText = new Map()));
  const hit = byText.get(text);
  if (hit) return hit;
  const found = new Set<string>();
  const latinWordsGone = text.replace(LOWER_WORD, (w) => (CYRILLIC.test(w) ? w : "·"));
  const lowerWordsGone = text.replace(LOWER_WORD, "·");
  for (const name of new Set(catalog.flatMap((d) => catalogNames(d)))) {
    // A name the catalogue itself writes in lower case has no capital to miss.
    if (!SINGLE_WORD.test(name.trim()) || !/\p{Lu}/u.test(name)) continue;
    if (!mentionsName(text, name)) continue;
    if (!mentionsName(CYRILLIC.test(name) ? latinWordsGone : lowerWordsGone, name)) found.add(name);
  }
  if (byText.size >= MAX_TEXTS) byText.clear();
  byText.set(text, found);
  return found;
}
