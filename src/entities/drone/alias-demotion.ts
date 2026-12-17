import { aliasFold, pluralIdentities } from "./alias-policy";
import {
  foldName,
  MIN_EQUIVALENCE_SOURCES,
  positions,
  type AliasSupport,
  type SupportPost,
} from "./alias-support";
import { aliasReplayTargets } from "./claim-lineage";
import type { AliasClaim, AliasDemotion, Drone } from "./types";

/**
 * A stored alias that is another entry's own name, worked without an analyst.
 *
 * An alias decides which entry a report is filed under. One that the catalogue carried before the
 * claim system, or that a list edit left verified, has no marker and no analyst's verdict, so the
 * alias loop's own recheck never looks at it (it only takes back what it approved). When such a name
 * is also what another entry is called, its reports land on the wrong entry.
 *
 * Such an alias says the two entries are one system, and the merge gate reads it as a reason to
 * merge them (merge-gate.ts), so the merge gate is asked first. Where it holds the two apart on
 * the catalogue's own word or an analyst's (a family and its member, an active relation, entries
 * marked as different, a rejected merge) the alias is wrong, and it goes back to being a candidate
 * unless two independent sources state the two names are one system. Otherwise the pair is the
 * merge loop's and this rule does nothing. A block that moves with what is filed under the entries
 * (figures far apart, numbered names no report equates, a cool-down) is no ground: the demotion
 * re-files those figures, so it would undo its own reason.
 *
 * Nothing is deleted and no verdict is written. The claim keeps a marker with what it rested on
 * (`AliasClaim.demotedAuto`), the posts that reached the entry only through the name are read
 * again, and the demotion is taken back when no other entry is called that any more or the merge
 * gate stops holding the two apart. An analyst who approves the alias owns it for good.
 *
 * Pure. The archive read and the writes are the caller's
 * (shared/infra/identity/alias-promotion.server.ts).
 */

export const ALIAS_DEMOTION_CATEGORY = "alias:demotion";
/** Posts handed back for reading per demotion, and again when it is taken back. */
export const MAX_DEMOTION_POSTS = 25;

export interface NameOwner {
  id: string;
  name: string;
}

/**
 * Fold of every entry's own names (its name and its Cyrillic name, never an alias) to the entry.
 * `view` is the catalogue as readers see it, so a merged entry is its keeper.
 */
export function ownNameIndex(view: readonly Drone[]): Map<string, NameOwner[]> {
  const index = new Map<string, NameOwner[]>();
  for (const d of view) {
    const folds = new Set<string>();
    for (const text of [d.name, d.cyrillic ?? ""]) {
      const fold = text ? aliasFold(text) : "";
      if (fold.length >= 3) folds.add(fold);
    }
    for (const fold of folds)
      index.set(fold, [...(index.get(fold) ?? []), { id: d.id, name: d.name }]);
  }
  return index;
}

/** A verified alias nobody has decided on: no analyst's verdict, no approval by the alias loop. */
export const isStoredAlias = (c: AliasClaim): boolean =>
  c.status === "verified" && !c.review && !c.auto;

/** Returned to candidate by the system, and still so. */
export const demotionInForce = (c: AliasClaim): boolean =>
  !!c.demotedAuto && !c.demotedAuto.revokedAt && c.status === "candidate" && !c.review && !c.auto;

/**
 * The other entry whose own name the alias is. `entry` is the catalogue entry the claim's holder
 * belongs to, as readers see it. Undefined when the name is the entry's own in another spelling.
 */
export function nameOwner(
  alias: string,
  entry: Drone,
  index: ReadonlyMap<string, NameOwner[]>,
): NameOwner | undefined {
  const fold = aliasFold(alias);
  if (!fold) return undefined;
  const own = new Set([entry.id, ...(entry.viewOf ?? [])]);
  let found: NameOwner | undefined;
  for (const key of [fold, ...pluralIdentities(fold)])
    for (const o of index.get(key) ?? []) {
      if (own.has(o.id)) return undefined;
      found ??= o;
    }
  return found;
}

/** Sources that state the two names are one system: never the count a short form earns by use. */
export const statedSources = (support: AliasSupport): number =>
  support.statedSources ?? support.equivalenceSources;

export interface DemotionGate {
  pass: boolean;
  reasons: string[];
  blocks: string[];
}

/**
 * The decision for one stored alias. `apart` is why the merge gate holds the entry and the name's
 * owner apart (its hard blocks; empty when it has none), `support` what the reports say. Without
 * `support` it says only whether the claim may be looked at: the archive is read for the ones
 * that may.
 */
export function demotionGate(
  claim: AliasClaim,
  owner: NameOwner | undefined,
  apart: readonly string[] | undefined,
  support?: AliasSupport,
): DemotionGate {
  const blocks: string[] = [];
  const reasons: string[] = [];
  if (claim.review) blocks.push("an analyst has ruled on it");
  else if (claim.auto) blocks.push("the alias loop approved it and rechecks it");
  else if (claim.status !== "verified") blocks.push("it is not a stored alias");
  // Taken back once, by the loop, the brake or an analyst: the same rule does not act on it again.
  if (claim.demotedAuto) blocks.push("it was returned to candidate before");
  if (!owner) blocks.push("no other entry is called this");
  else reasons.push(`it is the name of ${owner.name}`);
  if (owner && apart) {
    if (!apart.length)
      blocks.push("the merge gate does not hold the two entries apart: the merge loop decides");
    else reasons.push(`the two cannot be one entry: ${apart[0]}`);
  }
  if (support) {
    const stated = statedSources(support);
    const line = `${stated} of ${MIN_EQUIVALENCE_SOURCES} independent sources say the two names are one system`;
    // The reports back the alias against the catalogue's own word: the approval gate would take
    // it in on the same count, so it stays, and is read again later.
    if (stated >= MIN_EQUIVALENCE_SOURCES) blocks.push(`${line}: the reports back the alias`);
    else reasons.push(line);
  }
  return { pass: !!support && !!apart && blocks.length === 0, reasons, blocks };
}

/**
 * The marker a demotion leaves on the claim. `posts` are all the posts that reached the entry
 * through the name: the first MAX_DEMOTION_POSTS are handed back now, the rest are counted in
 * `postsLeft` and handed back on later runs.
 */
export function demotionMarker(
  owner: NameOwner,
  apart: readonly string[],
  support: AliasSupport,
  posts: readonly string[],
  at: string,
): AliasDemotion {
  const left = Math.max(0, posts.length - MAX_DEMOTION_POSTS);
  return {
    at,
    ownerId: owner.id,
    ownerName: owner.name,
    apart: apart.slice(0, 3),
    reports: support.reports,
    equivalenceSources: statedSources(support),
    posts: posts.slice(0, MAX_DEMOTION_POSTS),
    ...(left ? { postsLeft: left } : {}),
  };
}

/**
 * The posts that reached `stored` only through `alias`: every post a claim says it matched through
 * that alias, and every post that fed the entry, carries the alias and names it by none of
 * `otherNames`. `posts` are the archive's posts that carry the alias. A claim filed before lineage
 * was recorded is found by the second rule only. All of them: the caller hands back
 * MAX_DEMOTION_POSTS at a time.
 */
export function postsThroughAlias(
  stored: Drone,
  alias: string,
  otherNames: readonly string[],
  posts: readonly SupportPost[],
): string[] {
  const byLineage = aliasReplayTargets([stored], stored.id, [alias]).dispatchIds;
  const fed = new Set<string>();
  for (const spec of stored.specs)
    for (const claim of spec.claims) if (claim.sourceId) fed.add(claim.sourceId);
  const a = foldName(alias);
  const names = [...new Set(otherNames.map(foldName))].filter((n) => n.length >= 3 && n !== a);
  const byText = posts
    .filter((p) => {
      if (!fed.has(p.id)) return false;
      const text = foldName(p.text);
      return !names.some((n) => positions(text, n).length > 0);
    })
    .map((p) => p.id);
  return [...new Set([...byLineage, ...byText])];
}

/**
 * Why a demotion in force no longer holds, or undefined while it does: no other entry is called
 * that any more (it was merged into this one, retired or renamed), or the merge gate no longer
 * holds the two apart (`apartOf` gives its hard blocks for the entry and the name's owner), so the
 * alias is the merge loop's reason again.
 */
export function demotionLapsed(
  claim: AliasClaim,
  entry: Drone,
  index: ReadonlyMap<string, NameOwner[]>,
  apartOf?: (owner: NameOwner) => readonly string[],
): string | undefined {
  if (!demotionInForce(claim)) return undefined;
  const owner = nameOwner(claim.alias, entry, index);
  if (!owner) return `no other entry is called "${claim.alias}" any more`;
  if (apartOf && !apartOf(owner).length)
    return `nothing holds ${entry.name} and ${owner.name} apart any more: the merge loop decides`;
  return undefined;
}
