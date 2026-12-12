/**
 * A closed lexicon that folds a free-text name to one kind: data in the style of the taxonomy
 * (entities/normalization/taxonomy.ts), not a pile of regular expressions. Used for the kinds of
 * sensor and payload a report names (sensor-kind.ts, payload-kind.ts); nothing here is stored.
 *
 * A word is the start of a word in the name, so "тепловіз" reads "тепловізійна" and "тепловізор";
 * written with a leading "=" it must be the whole word ("=ir" is not "irregular"). Case, hyphens
 * and punctuation do not matter. The first entry whose word appears wins, so the entries run from
 * the most specific kind to the most general.
 */
export interface KindEntry<K extends string> {
  kind: K;
  words: readonly string[];
}

/** Lower case, every run of punctuation one space, the name padded so a word matches whole. */
export function foldName(s: string): string {
  return ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

export function kindOf<K extends string>(
  name: string,
  lexicon: readonly KindEntry<K>[],
): K | undefined {
  const text = foldName(name);
  for (const { kind, words } of lexicon) {
    for (const w of words) {
      const exact = w.startsWith("=");
      const folded = foldName(exact ? w.slice(1) : w);
      if (text.includes(exact ? folded : folded.trimEnd())) return kind;
    }
  }
  return undefined;
}
