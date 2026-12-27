import { catalogNames } from "./catalog-names";
import { mentionsName } from "./name-key";
import type { Drone } from "./types";

/** One word of letters. A name with a digit, a hyphen or a second word is never a common noun. */
const SINGLE_WORD = /^\p{L}+$/u;

/** A word written in lower case throughout, not in quotes: "«шахедами»" is a name in small letters. */
const LOWER_WORD =
  /(?<![\p{L}\p{N}«"“„'‘’-])\p{Ll}+(?:[-‐‑]\p{Ll}+)*(?![\p{L}\p{N}]|[-‐‑][\p{Lu}\p{N}])/gu;

const CYRILLIC = /\p{Script=Cyrillic}/u;

/**
 * Common words that a system's name spells with its own capitals: "SMArt". Title case makes the word
 * look like the name ("Smart Munitions"). A closed list: "SkyCtrl" is another way to write SKYctrl.
 */
const SPELLED_OUT: ReadonlySet<string> = new Set(["smart"]);
/** Whether the post writes such a name its own way or in capitals; "Smart Munitions" does neither. */
const writtenAsName = (text: string, name: string) =>
  [name, name.toUpperCase()].some((n) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${n}(?![\\p{L}])`, "u").test(text),
  );

export interface OrdinaryNames {
  /** Names that count as no other system in this post. */
  other: ReadonlySet<string>;
  /**
   * Names that do not count as the claim's own system: the same, and a word the post only writes
   * small in the name's own script. "До 500 кг вантажу за один рейс" filed another robot's payload
   * under the Tu-143 "Рейс". Vouching for a figure asks for more than doubting one does. So does a
   * name the post never spells its own way: "Laser Guided Smart Munitions" names no SMArt.
   */
  own: ReadonlySet<string>;
}

const NONE: OrdinaryNames = { other: new Set(), own: new Set() };
const cache = new WeakMap<readonly Drone[], Map<string, OrdinaryNames>>();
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
 * a common noun. That is for another system's name; this system's own is read stricter (`own`).
 */
export function ordinaryNames(text: string | undefined, catalog: readonly Drone[]): OrdinaryNames {
  if (!text) return NONE;
  let byText = cache.get(catalog);
  if (!byText) cache.set(catalog, (byText = new Map()));
  const hit = byText.get(text);
  if (hit) return hit;
  const other = new Set<string>();
  const own = new Set<string>();
  const latinWordsGone = text.replace(LOWER_WORD, (w) => (CYRILLIC.test(w) ? w : "·"));
  const lowerWordsGone = text.replace(LOWER_WORD, "·");
  for (const name of new Set(catalog.flatMap((d) => catalogNames(d)))) {
    // A name the catalogue itself writes in lower case has no capital to miss.
    if (!SINGLE_WORD.test(name.trim()) || !/\p{Lu}/u.test(name)) continue;
    if (!mentionsName(text, name)) continue;
    if (SPELLED_OUT.has(name.trim().toLowerCase()) && !writtenAsName(text, name.trim()))
      own.add(name);
    if (mentionsName(lowerWordsGone, name)) continue;
    own.add(name);
    if (!CYRILLIC.test(name) || !mentionsName(latinWordsGone, name)) other.add(name);
  }
  const found = { other, own };
  if (byText.size >= MAX_TEXTS) byText.clear();
  byText.set(text, found);
  return found;
}
