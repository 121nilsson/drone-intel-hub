import { normalizeForHash } from "./simhash";

/**
 * How much of a new post's wording must stand in the stored one for it to be a copy.
 *
 * Measured on 2027-01-02 on the 6,621 pairs of stored posts whose fingerprints are at most ten bits
 * apart: 5,568 share under a tenth of their three-word runs and 337 share nine tenths or more, with
 * little between. What lies between 0.5 and 0.8 is one channel's template around another report.
 */
const COPIED_SHARE = 0.8;

/** Words read as one run: enough that two reports on one subject share few of them by chance. */
const RUN = 3;

function runsOf(words: readonly string[]): Set<string> {
  const size = Math.min(RUN, words.length);
  const runs = new Set<string>();
  for (let i = 0; i + size <= words.length; i++) runs.add(words.slice(i, i + size).join(" "));
  return runs;
}

/**
 * Words written with a capital: names, most of them. Without the stored post's having them the post is
 * about something else, however alike the rest is ("Shahed" for "Lancet" in one sentence).
 */
const CAPITALISED = /(?<![\p{L}\p{N}@#])\p{Lu}[\p{L}\p{N}]+/gu;

/**
 * Whether `text` tells nothing that `stored` does not: nearly all its wording stands there, and every
 * figure and name. This decides a duplicate, since a near fingerprint does not: a duplicate's text is thrown
 * away, and until 2027-01-02 more than half of those thrown away were other stories.
 *
 * It asks about the new post and not about the two alike. A teaser of a stored article adds nothing,
 * but the article behind a stored teaser does. Figures are asked by themselves because a daily report
 * is the day before's with other numbers ("air defence downed 140 of 176"). Of the 560 cases in the
 * same pairs that pass without asking about names, 40 had a new one, most of them another article
 * inside one site's page furniture.
 */
export function addsNothingTo(text: string, stored: string): boolean {
  const words = normalizeForHash(text).split(" ").filter(Boolean);
  if (!words.length) return false;
  const held = normalizeForHash(stored).split(" ").filter(Boolean);
  const heldWords = new Set(held);
  if (words.some((w) => /\p{N}/u.test(w) && !heldWords.has(w))) return false;
  const names = text.replace(/https?:\/\/\S+/g, " ").match(CAPITALISED) ?? [];
  // Folded as the stored words are: lower case alone leaves a dot on the Turkish "İHA".
  const nameWords = normalizeForHash(names.join(" ")).split(" ").filter(Boolean);
  if (nameWords.some((w) => !heldWords.has(w))) return false;
  const runs = runsOf(words);
  const heldRuns = runsOf(held);
  let shared = 0;
  for (const run of runs) if (heldRuns.has(run)) shared++;
  return shared >= runs.size * COPIED_SHARE;
}
