import { phoneticKey } from "./name-key";

/**
 * Which spellings of an organisation or a maker are one name. Only what the repo's
 * transliteration key supports: the same name in two alphabets ("Калашников" / "Kalashnikov"), in
 * Russian and Ukrainian, or with and without a space ("Fire Point" / "FirePoint"). Two Latin
 * spellings that only sound alike ("Enix" / "ENIKS") stay apart: that is similarity, not spelling.
 */
export interface Spelling {
  key: string;
  label: string;
  /** Ids of the systems it is filed on. */
  systems: ReadonlySet<string>;
}

const isLatin = (s: string) => !/\p{Script=Cyrillic}/u.test(s);
const letters = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
/** Shorter keys collide between different names. */
const MIN_KEY = 4;

/** From every key to the key of its group, for keys that are not alone; the first one given leads. */
export function spellingGroups(spellings: readonly Spelling[]): Map<string, string> {
  const leader = new Map<string, string>();
  const join = (a: Spelling, b: Spelling) => {
    const to = leader.get(a.key) ?? a.key;
    const from = leader.get(b.key) ?? b.key;
    if (to === from) return;
    for (const [k, v] of leader) if (v === from) leader.set(k, to);
    leader.set(from, to);
    leader.set(b.key, to);
    leader.set(a.key, to);
  };
  const eachPair = (
    keyOf: (s: Spelling) => string,
    same: (a: Spelling, b: Spelling) => boolean,
  ) => {
    const by = new Map<string, Spelling[]>();
    for (const s of spellings) {
      const key = keyOf(s);
      if (key.length < MIN_KEY) continue;
      const group = by.get(key);
      if (!group) by.set(key, [s]);
      else {
        for (const other of group) if (same(other, s)) join(other, s);
        group.push(s);
      }
    }
  };
  eachPair(
    (s) => phoneticKey(s.label),
    (a, b) => !isLatin(a.label) || !isLatin(b.label) || letters(a.label) === letters(b.label),
  );
  // "Rheinolds" / "Рейнольдс": the h after an r has no Cyrillic letter, so the keys differ by it.
  // Joined only across the two alphabets and when both are named on one system.
  eachPair(
    (s) => phoneticKey(s.label).replace(/rh/g, "r"),
    (a, b) =>
      isLatin(a.label) !== isLatin(b.label) && [...a.systems].some((id) => b.systems.has(id)),
  );
  return leader;
}
