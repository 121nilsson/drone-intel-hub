import { catalogNames } from "./catalog-names";
import { mentionsName, phoneticKey } from "./name-key";
import type { Drone } from "./types";
import { hasNamedMaker, namesMakerOf, spellsMakerOf } from "./verification-namesake";

/**
 * Which entry a post means by a name that two entries have. L3Harris's VAMPIRE, a rocket launcher
 * against drones, was filed for two months under Baba Yaga, the bomber drone Ukraine calls Vampire:
 * names are compared without case and script, so every reader found the one entry with that name.
 *
 * The match a reading comes with stands unless the post has the shared name and says it is the other:
 *  - a name only the matched entry has ("Baba Yaga") keeps it, whatever else the post names;
 *  - the other's maker by its whole name, and not the matched one's, says it is the other. Where the
 *    matched entry has no maker the post's silence means little, so then only if the name is what the
 *    other is called, not an alias: Raduga in a post on the Kh-22 is no sign of the Kh-32;
 *  - then the spelling, where the two differ in capitals only and one is an acronym: a post that
 *    never writes "VAMPIRE" ("Вампир", "Vampir") means the other, and one that writes only that
 *    means the acronym. A line all in capitals says nothing.
 *
 * Pure. It only chooses between entries that are both in the catalogue under the name; what a post
 * says of a namesake the catalogue lacks is `verification-namesake.ts`.
 */

const keysOf = (d: Drone) => new Set(catalogNames(d).map(phoneticKey));

const byKeyCache = new WeakMap<readonly Drone[], ReadonlyMap<string, readonly Drone[]>>();

/** The entries that have each name, folded; only names of more than one entry. */
function sharedNames(catalog: readonly Drone[]): ReadonlyMap<string, readonly Drone[]> {
  const hit = byKeyCache.get(catalog);
  if (hit) return hit;
  const all = new Map<string, Drone[]>();
  for (const d of catalog)
    for (const key of keysOf(d)) {
      const same = all.get(key);
      if (same) same.push(d);
      else all.set(key, [d]);
    }
  const shared = new Map([...all].filter(([key, entries]) => key && entries.length > 1));
  byKeyCache.set(catalog, shared);
  return shared;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The name as it is spelled, capitals and all, with an English plural or possessive. */
const spells = (text: string, name: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?:['’]?s)?(?![\\p{L}\\p{N}])`, "u").test(text);

const isAcronym = (name: string) => name === name.toUpperCase();

/** Whether the post spells the shared name as the rival does and not as the matched entry does. */
function spelledAs(post: string, rival: readonly string[], matched: readonly string[]): boolean {
  const pairs = rival.flatMap((r) =>
    matched
      .filter((m) => isAcronym(r) !== isAcronym(m) && r.toLowerCase() === m.toLowerCase())
      .map((m) => ({ r, m })),
  );
  if (!pairs.length) return false;
  const lines = post.split(/\n+/);
  const mixed = lines.filter((l) => /\p{Ll}{3}/u.test(l)).join("\n");
  // The name stands in a headline all in capitals: whether it is the acronym cannot be seen there.
  const shouted = pairs.some(({ r, m }) => {
    const acronym = isAcronym(r) ? r : m;
    return spells(post, acronym) && !spells(mixed, acronym);
  });
  if (shouted) return pairs.some(({ r }) => !isAcronym(r) && spells(mixed, r));
  return (
    pairs.some(({ r }) => !isAcronym(r) || spells(mixed, r)) &&
    !pairs.some(({ m }) => spells(mixed, m))
  );
}

export function entryMeant(matched: Drone, post: string, catalog: readonly Drone[]): Drone {
  const shared = sharedNames(catalog);
  const names = catalogNames(matched);
  // Only a name the post has can be the one it means another by.
  const rivals = new Set(
    names
      .filter((n) => shared.has(phoneticKey(n)) && mentionsName(post, n))
      .flatMap((n) => shared.get(phoneticKey(n))!)
      .filter((d) => d.id !== matched.id),
  );
  if (!rivals.size) return matched;
  const own = names.filter((n) => !shared.has(phoneticKey(n)));
  if (own.some((n) => mentionsName(post, n)) || namesMakerOf(matched, post)) return matched;
  const keys = keysOf(matched);
  const known = hasNamedMaker(matched);
  const makers = [...rivals].filter(
    (d) => (known || keys.has(phoneticKey(d.name))) && spellsMakerOf(d, post),
  );
  if (makers.length) return makers.length === 1 ? makers[0]! : matched;
  const spelled = [...rivals].filter((d) => spelledAs(post, catalogNames(d), names));
  return spelled.length === 1 ? spelled[0]! : matched;
}
