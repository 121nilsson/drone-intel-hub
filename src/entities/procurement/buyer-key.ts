import { countryCode } from "@/entities/normalization/country";
import { DEMONYM, buyerName } from "./display";
import { isUnknown } from "./same-deal";

/**
 * One buyer under its several spellings, for filtering: "U.S. Navy" and "US Navy", "Polish Defense
 * Ministry" and "Ministry of Defence of Poland". The key is the country the name states and its
 * remaining words in any order. Only spelling is folded: "U.S. Department of War" and "U.S. Army"
 * stay two buyers, and the record keeps the name the report used.
 */

const WORD: Record<string, string> = {
  defence: "defense",
  defences: "defense",
  mod: "defense ministry",
  dod: "defense department",
  dow: "war department",
  forces: "force",
  marines: "marine corps",
};
/** Words that say nothing about which buyer it is. */
const FILLER = new Set([
  "the",
  "a",
  "of",
  "and",
  "for",
  "government",
  "state",
  "republic",
  "kingdom",
]);
const SHORT = new Set(["US", "UK", "UAE", "EU"]);

/** The country a run of words names, by its name, its adjective or the short form in capitals. */
function countryOf(words: readonly string[]): string | undefined {
  const text = words.join(" ");
  if (words.length === 1 && DEMONYM[text.toLowerCase()]) return DEMONYM[text.toLowerCase()];
  if (text.length <= 3 && !SHORT.has(text)) return undefined;
  const code = countryCode(text);
  return /^[A-Z]{2}$/.test(code) ? code : undefined;
}

/** The key of one buyer's name, "PL:defense_ministry"; "" when it names nobody. */
export function buyerKey(name: string): string {
  let words = name
    .normalize("NFKC")
    // "U.S." and "US" are one word, and "Ukraine's" is Ukraine.
    .replace(/\b(?:\p{Lu}\.){2,}/gu, (m) => m.replaceAll(".", ""))
    .replace(/['’]s\b/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const countries = new Set<string>();
  for (let n = Math.min(3, words.length); n >= 1; n--)
    for (let i = 0; i + n <= words.length;) {
      const code = countryOf(words.slice(i, i + n));
      if (!code) {
        i++;
        continue;
      }
      countries.add(code);
      words = [...words.slice(0, i), ...words.slice(i + n)];
    }
  const rest = words
    .flatMap((w) => (WORD[w.toLowerCase()] ?? w.toLowerCase()).split(" "))
    .filter((w) => !FILLER.has(w));
  // "Ministry of National Defence" and "Ministry of Defence" are one ministry.
  const ministry = rest.includes("ministry") && rest.includes("defense");
  const kept = [...new Set(rest.filter((w) => !(ministry && w === "national")))].sort();
  if (!countries.size && !kept.length) return "";
  return `${[...countries].sort().join("_")}:${kept.join("_")}`;
}

export const isBuyerKey = (value: string) => /^(?:[A-Z]{2}(?:_[A-Z]{2})*)?:/.test(value);

export interface Buyer {
  key: string;
  name: string;
}

/** "Germany, Netherlands and Sweden" as its countries; any other name whole. */
function countriesApart(name: string): string[] {
  const parts = name.split(/,\s*(?:and\s+)?|\s+and\s+/).map((p) => p.trim());
  return parts.length > 1 && parts.every((p) => /^[A-Z]{2}:$/.test(buyerKey(p))) ? parts : [name];
}

/**
 * The buyers a record names. "UK Ministry of Defence / British Army" is two, and is found under
 * either. A name in another alphabet with a Latin one in its bracket ("ВМФ США (US Navy)") is read
 * by the Latin one.
 */
export function buyersOf(customer: string | undefined): Buyer[] {
  if (isUnknown(customer)) return [];
  const text = customer!.trim();
  const inside = /\(([^)]+)\)/.exec(text)?.[1]?.trim();
  const first = buyerName(text);
  const latin = inside && !/[a-z]/i.test(first) && /[a-z]/i.test(inside) ? inside : first;
  const out = new Map<string, Buyer>();
  for (const part of latin.split(/\s+\/\s+|\s*;\s*/).flatMap(countriesApart)) {
    const name = part.trim();
    const key = buyerKey(name);
    if (key && !out.has(key)) out.set(key, { key, name });
  }
  return [...out.values()];
}
