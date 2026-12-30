import { phoneticKey, phoneticText } from "./name-key";
import { declined, parentListing, storedEdges } from "./system-hierarchy";
import type { AliasClaim, Drone, NameOf } from "./types";

/**
 * What the catalogue's families look like they should be, read from its names alone. Nothing is
 * applied here: each kind of proposal is worked by an identity loop on the reports (`FAMILY_WORK`
 * says which, and what it waits for), and the Families page shows the list with the analyst's
 * override beside it.
 *
 * Pure, and read from the catalogue's own names, so it works for any family, not a list of
 * known ones:
 * - an entry that others are numbered after ("Geran" → Geran-2, Geran-3) is a family;
 * - a numbered entry not yet linked to it is a variant of it;
 * - a name filed in the wrong place: an alias that is another entry's own name ("Geran" on
 *   Shahed-131), or a designation carried as a family's alias ("Shahed-136" on Geran);
 * - an entry with the family's names under another spelling is the same family, to be merged.
 */

export type FamilyProposal =
  | { kind: "family_class"; id: string; droneId: string; reason: string }
  | { kind: "variant_link"; id: string; sourceId: string; targetId: string; reason: string }
  | {
      kind: "alias_conflict";
      id: string;
      droneId: string;
      aliasClaimId: string;
      alias: string;
      /** The name is another entry's own, or a numbered designation carried by a family. */
      cause: "other_entry" | "designation";
      /**
       * The alias loop has already decided on this alias and does not return it to candidate: it
       * approved the alias on the reports, or returned it once and took that back.
       */
      held?: true;
      reason: string;
    }
  | { kind: "merge"; id: string; keepId: string; mergeId: string; reason: string };

/** What works a proposal without an analyst, and what that waits for. */
export type FamilyWorkKey =
  | "merge"
  | "family_class"
  | "variant_link"
  | "alias_other_entry"
  | "alias_held"
  | "alias_designation";

export const FAMILY_WORK: Record<FamilyWorkKey, { by: string; waitsFor: string }> = {
  merge: {
    by: "the merge loop, and the duplicate jury where the merge gate cannot decide",
    waitsFor:
      "a strong reason (a shared Wikidata item, two independent sources stating the names equivalent, or one name in two spellings with the same figures) and no hard block; two readers who both say the entries differ mark them as two systems instead",
  },
  family_class: {
    by: "the family loop, daily",
    waitsFor:
      "two verified variants, few figures of its own, no numbered name, and two independent sources using the name generically",
  },
  variant_link: {
    by: "the relation loop",
    waitsFor:
      "two independent sources saying it is a variant of the other entry, and none saying otherwise",
  },
  alias_other_entry: {
    by: "the merge loop first, then the alias loop",
    waitsFor:
      "the merge gate: where it holds nothing against the two entries they are merged on this alias; where it holds them apart, the alias goes back to being a candidate on the alias loop's next runs, unless two independent sources say the two names are one system",
  },
  alias_held: {
    by: "the merge loop",
    waitsFor:
      "the merge gate's verdict on the two entries; the alias loop approved this alias on the reports and rechecks it daily, or returned it once and took that back, and does not return it again",
  },
  alias_designation: {
    by: "the split loop",
    waitsFor:
      "two independent sources stating the name is a variant of this entry, none contradicting it, and figures filed through the name; it then becomes its own entry",
  },
};

/** Which loop works a proposal. */
export function familyWorkKey(p: FamilyProposal): FamilyWorkKey {
  if (p.kind !== "alias_conflict") return p.kind;
  if (p.cause === "designation") return "alias_designation";
  return p.held ? "alias_held" : "alias_other_entry";
}

/** A designation: letters then a number ("Shahed-136", "Ланцет-3"), not a family's name. */
const isDesignation = (alias: string) => /\p{L}[\s-]?\d{2,}/u.test(alias);

/** The alias claims that feed an entry's identity and that no analyst has ruled on. */
const openAliases = (d: Drone): AliasClaim[] =>
  (d.aliasClaims ?? []).filter((c) => !c.review && c.status === "verified");

export function familyProposals(
  catalog: readonly Drone[],
  /** What the reasons call an entry. The names themselves are always read as stored. */
  nameOf: NameOf = (d) => d.name,
): FamilyProposal[] {
  const out: FamilyProposal[] = [];
  const families = new Map<string, Drone[]>();

  // A family is what two or more entries are numbered after, or what the analyst has called one.
  // An entry that merely has variants linked to it is a platform with variants (F-35A, Patriot),
  // which variant_of describes without making it an umbrella.
  //
  // Found by prefix, each name folded once: "geran 2" is numbered after whichever entry is called
  // "geran". Comparing every pair re-folded both names each time, a stall on a page that re-runs
  // this on every catalogue change.
  const byFolded = new Map<string, Drone[]>();
  for (const d of catalog) {
    const k = phoneticText(d.name);
    if (k) byFolded.set(k, [...(byFolded.get(k) ?? []), d]);
  }
  const numbered = new Map<string, Drone[]>();
  for (const v of catalog) {
    const n = phoneticText(v.name);
    for (let i = n.indexOf(" "); i > 0; i = n.indexOf(" ", i + 1)) {
      if (!/^\d+[a-z]{0,2}$/.test(n.slice(i + 1).replace(/ /g, ""))) continue;
      for (const f of byFolded.get(n.slice(0, i)) ?? [])
        if (f.id !== v.id) numbered.set(f.id, [...(numbered.get(f.id) ?? []), v]);
    }
  }
  for (const f of catalog) {
    const variants = numbered.get(f.id) ?? [];
    if (variants.length >= 2 || f.systemClass === "family") families.set(f.id, variants);
  }
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const member = new Set([...numbered.values()].flat().map((d) => d.id));

  for (const [familyId, variants] of families) {
    const f = byId.get(familyId)!;
    if (!f.systemClass)
      out.push({
        kind: "family_class",
        id: `family_class:${f.id}`,
        droneId: f.id,
        reason: `${variants.map(nameOf).join(", ")} are numbered after it`,
      });
  }

  for (const [familyId, variants] of numbered) {
    const f = byId.get(familyId)!;
    for (const v of variants) {
      // Linked already - by its own pointer or the parent's legacy list - or turned down.
      if (storedEdges(v).some((e) => e.kind === "variant_of")) continue;
      if (parentListing(v, catalog) || declined(v, f.id, "variant_of")) continue;
      out.push({
        kind: "variant_link",
        id: `variant_link:${v.id}:${f.id}`,
        sourceId: v.id,
        targetId: f.id,
        reason: `${nameOf(v)} is numbered after ${nameOf(f)}`,
      });
    }
  }

  // Names filed in the wrong place.
  const byNameKey = new Map<string, Drone>();
  for (const d of catalog) {
    const k = phoneticKey(d.name);
    if (k.length >= 3 && !byNameKey.has(k)) byNameKey.set(k, d);
  }
  for (const d of catalog) {
    const family = families.has(d.id);
    for (const c of openAliases(d)) {
      const owner = byNameKey.get(phoneticKey(c.alias));
      if (owner && owner.id !== d.id) {
        out.push({
          kind: "alias_conflict",
          id: `alias_conflict:${d.id}:${c.id}`,
          droneId: d.id,
          aliasClaimId: c.id,
          alias: c.alias,
          cause: "other_entry",
          ...(c.auto || c.demotedAuto ? { held: true as const } : {}),
          reason: `"${c.alias}" is the name of ${nameOf(owner)}; filed here, its reports land on ${nameOf(d)}`,
        });
      } else if (family && isDesignation(c.alias)) {
        out.push({
          kind: "alias_conflict",
          id: `alias_conflict:${d.id}:${c.id}`,
          droneId: d.id,
          aliasClaimId: c.id,
          alias: c.alias,
          cause: "designation",
          reason: `"${c.alias}" is a designation; on the ${nameOf(d)} family it files that model's reports under the whole family`,
        });
      }
    }
  }

  // Another entry that is the same family under another spelling: most of the names either one
  // answers to are the other's too. Compared directly, pair by pair - duplicate grouping is
  // transitive, and through poisoned aliases it chained Banderol and Shahed-131 onto Geran.
  const names = (d: Drone) =>
    new Set(
      [d.name, d.cyrillic ?? "", ...(d.aliases ?? [])]
        .map(phoneticKey)
        .filter((k) => k.length >= 3),
    );
  // A numbered variant of any family is that family's member, never a duplicate of another.
  const isVariant = (d: Drone) => member.has(d.id);
  const proposedPairs = new Set<string>();
  for (const familyId of families.keys()) {
    const f = byId.get(familyId)!;
    const fn = names(f);
    for (const other of catalog) {
      if (other.id === f.id || isVariant(other)) continue;
      const on = names(other);
      const shared = [...on].filter((k) => fn.has(k)).length;
      const overlap = shared / Math.min(fn.size, on.size);
      if (shared < 3 || overlap < 0.5) continue;
      // The analyst has said these are different systems.
      if (f.distinctFrom?.includes(other.id) || other.distinctFrom?.includes(f.id)) continue;
      const pair = [f.id, other.id].sort().join("|");
      if (proposedPairs.has(pair)) continue;
      proposedPairs.add(pair);
      // Keep the entry more variants are numbered after; on a tie, the older one.
      const fScore = numbered.get(f.id)?.length ?? 0;
      const oScore = numbered.get(other.id)?.length ?? 0;
      const keepOther =
        oScore > fScore || (oScore === fScore && (other.createdAt ?? "") < (f.createdAt ?? ""));
      const [keep, merge] = keepOther ? [other, f] : [f, other];
      out.push({
        kind: "merge",
        id: `merge:${keep.id}:${merge.id}`,
        keepId: keep.id,
        mergeId: merge.id,
        reason: `${nameOf(merge)} answers to ${shared} of the same names as ${nameOf(keep)}`,
      });
    }
  }
  return out;
}
