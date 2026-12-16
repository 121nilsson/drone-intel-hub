import type { Drone } from "./types";
import { phoneticKey } from "./name-key";
import { aliasStem, pluralIdentities } from "./alias-policy";

export interface DuplicateGroup {
  /** Stable for React keys and per-group UI state: the sorted member ids. */
  key: string;
  name: string;
  drones: Drone[];
  ids: string[];
  /** Why these were grouped, for the analyst deciding whether to merge. */
  reasons: string[];
}

/** Keys shorter than this ("ka", "s3") are too common to mean anything once folded. */
const MIN_KEY = 3;

/**
 * Catalog entries that are probably the same system, for the Catalog page's merge suggestions.
 *
 * Linked when:
 * - their names or Cyrillic names have the same phonetic key ("Ланцет-3" / "Lancet-3",
 *   "Shahed 136" / "Shahed-136");
 * - one's name is another's alias ("Geran-2" on the Shahed-136 card). Alias-to-alias overlap
 *   does not count: a shared "Shahed" alias would otherwise group Shahed-136 with Shahed-238,
 *   the same rule the reference import follows;
 * - the same word appears as bare singular and plural names ("Patriot" / "Patriots"), or an
 *   alias matches a name once its trailing category tail is set aside ("Patriot systems");
 * - one name is the other with one descriptive word added ("AIM-120" / "AIM-120 AMRAAM"): the word
 *   is a plain word of five letters or more, never a designation ("Hammer" / "Hammer XLR" are a
 *   system and its variant, and "Switchblade 300" is a model);
 * - they point at the same Wikidata item.
 *
 * Groups are transitive (A~B and B~C puts all three together) and are only suggestions: merging
 * stays an analyst action. A pair listed in `distinctFrom` is never put in one group, directly or
 * through a third entry: the link that would do it is skipped.
 */
export function duplicateGroups(drones: readonly Drone[]): DuplicateGroup[] {
  const parent = drones.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const reasons = new Map<number, Set<string>>();
  // Pairs an analyst marked "different systems". Groups are transitive, so the check is on the
  // whole of both groups: a link that would bring a distinct pair into one group is not made.
  const indexById = new Map(drones.map((d, i) => [d.id, i]));
  // A mark written against a merged-away member points at the entry that now answers for it.
  drones.forEach((d, i) => {
    for (const m of d.viewOf ?? []) if (!indexById.has(m)) indexById.set(m, i);
  });
  const distinct = new Map<number, Set<number>>();
  drones.forEach((d, i) => {
    // The system's own marks (`distinctAuto`) count exactly as the analyst's `distinctFrom`.
    for (const id of [...(d.distinctFrom ?? []), ...(d.distinctAuto ?? []).map((m) => m.with)]) {
      const j = indexById.get(id);
      if (j === undefined || j === i) continue;
      distinct.set(i, (distinct.get(i) ?? new Set()).add(j));
      distinct.set(j, (distinct.get(j) ?? new Set()).add(i));
    }
  });
  const members = new Map<number, number[]>();
  const membersOf = (root: number) => members.get(root) ?? [root];
  const union = (a: number, b: number, why: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb && distinct.size) {
      const right = new Set(membersOf(rb));
      if (membersOf(ra).some((m) => [...(distinct.get(m) ?? [])].some((o) => right.has(o)))) return;
    }
    if (ra !== rb) {
      members.set(ra, [...membersOf(ra), ...membersOf(rb)]);
      members.delete(rb);
    }
    const merged = new Set([...(reasons.get(ra) ?? []), ...(reasons.get(rb) ?? []), why]);
    if (ra !== rb) parent[rb] = ra;
    reasons.set(find(a), merged);
  };

  const byNameKey = new Map<string, number>();
  const byWikidata = new Map<string, number>();
  drones.forEach((d, i) => {
    for (const name of [d.name, d.cyrillic ?? ""]) {
      const key = phoneticKey(name);
      if (key.length < MIN_KEY) continue;
      const other = byNameKey.get(key);
      if (other === undefined) byNameKey.set(key, i);
      else if (other !== i) union(other, i, "same name in another spelling");
    }
    for (const id of [d.reference?.wikidataId, ...(d.reference?.alsoIds ?? [])]) {
      if (!id) continue;
      const other = byWikidata.get(id);
      if (other === undefined) byWikidata.set(id, i);
      else if (other !== i) union(other, i, `same Wikidata item (${id})`);
    }
  });

  // A name and the same name with one plain descriptive word beside it.
  const tokens = (n: string) =>
    n
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  const names = drones.map((d) => tokens(d.name));
  // Keep the original short-name then long-name order. A distinct pair can block a
  // later union through either group, so joining as we discover long names would differ.
  const extensions = new Map<string, { j: number; extra: string }[]>();
  const index = (key: string, j: number, extra: string) => {
    if (!/^\p{L}{5,}$/u.test(extra)) return;
    const bucket = extensions.get(key);
    if (bucket) bucket.push({ j, extra });
    else extensions.set(key, [{ j, extra }]);
  };
  names.forEach((long, j) => {
    if (long.length < 2) return;
    const prefix = long.slice(0, -1).join(" ");
    const suffix = long.slice(1).join(" ");
    index(prefix, j, long[long.length - 1]!);
    if (suffix !== prefix) index(suffix, j, long[0]!);
  });
  names.forEach((short, i) => {
    if (short.join("").length < 4 && !short.some((t) => /\d/.test(t))) return;
    for (const { j, extra } of extensions.get(short.join(" ")) ?? [])
      union(i, j, `"${drones[j]!.name}" is "${drones[i]!.name}" with the word "${extra}" added`);
  });

  // The same name in bare singular and plural grew its own card once ("Patriots" sat next to
  // "Patriot" and collected its own procurements). Bridged only after the map is complete, so
  // either spelling can find the other; still analyst-confirmed, never an automatic merge. The
  // shared plural identities carry the fold's own t/s tail swap ("Patriots" stores "patrios").
  for (const [key, i] of [...byNameKey]) {
    for (const alt of pluralIdentities(key)) {
      if (alt.length < MIN_KEY) continue;
      const other = byNameKey.get(alt);
      if (other !== undefined && other !== i) union(other, i, "same name differing only in plural");
    }
  }

  drones.forEach((d, i) => {
    for (const alias of d.aliases) {
      // Exact key, as before; plus the alias with its trailing category tail (and any plural
      // "s") stripped: a card carrying "Patriot systems" matches the card named "Patriot".
      const probes = new Set<string>();
      const key = phoneticKey(alias);
      if (key.length >= MIN_KEY) probes.add(key);
      const stem = aliasStem(alias).trim();
      if (stem && stem.toLowerCase() !== alias.trim().toLowerCase()) {
        const stemKey = phoneticKey(stem);
        if (stemKey.length >= MIN_KEY) {
          probes.add(stemKey);
          probes.add(stemKey.endsWith("s") ? stemKey.slice(0, -1) : `${stemKey}s`);
        }
      }
      for (const probe of probes) {
        const other = byNameKey.get(probe);
        if (other !== undefined && other !== i)
          union(other, i, `"${alias}" is an alias of one and the name of another`);
      }
    }
  });

  const groups = new Map<number, number[]>();
  drones.forEach((_, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });
  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([root, members]) => {
      const group = members.map((i) => drones[i]!);
      const ids = group.map((d) => d.id);
      return {
        key: [...ids].sort().join("|"),
        name: group[0]!.name,
        drones: group,
        ids,
        reasons: [...(reasons.get(root) ?? [])],
      };
    });
}
