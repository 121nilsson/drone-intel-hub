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
 * is also what another entry is called, its reports land on the wrong entry. The rule here reads
 * the reports: unless two independent sources state the two names are one system (which is the
 * merge loop's case, not this one), the alias goes back to being a candidate.
 *
 * Nothing is deleted and no verdict is written. The claim keeps a marker with what it rested on
 * (`AliasClaim.demotedAuto`), the posts that reached the entry only through the name are read
 * again, and the demotion is taken back when no other entry is called that any more. An analyst
 * who approves the alias owns it for good.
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
 * The decision for one stored alias. Without `support` it says only whether the claim may be
 * looked at: the archive is read for the ones that may.
 */
export function demotionGate(
  claim: AliasClaim,
  owner: NameOwner | undefined,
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
  if (support) {
    const stated = statedSources(support);
    const line = `${stated} of ${MIN_EQUIVALENCE_SOURCES} independent sources say the two names are one system`;
    if (stated >= MIN_EQUIVALENCE_SOURCES) blocks.push(`${line}: a merge decides it`);
    else reasons.push(line);
  }
  return { pass: !!support && blocks.length === 0, reasons, blocks };
}

/** The marker a demotion leaves on the claim. */
export function demotionMarker(
  owner: NameOwner,
  support: AliasSupport,
  posts: readonly string[],
  at: string,
): AliasDemotion {
  return {
    at,
    ownerId: owner.id,
    ownerName: owner.name,
    reports: support.reports,
    equivalenceSources: statedSources(support),
    posts: posts.slice(0, MAX_DEMOTION_POSTS),
  };
}

/**
 * The posts that reached `stored` only through `alias`: every post a claim says it matched through
 * that alias, and every post that fed the entry, carries the alias and names it by none of
 * `otherNames`. `posts` are the archive's posts that carry the alias. A claim filed before lineage
 * was recorded is found by the second rule only.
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
  return [...new Set([...byLineage, ...byText])].slice(0, MAX_DEMOTION_POSTS);
}

/**
 * Why a demotion in force no longer holds, or undefined while it does: no other entry is called
 * that any more (it was merged into this one, retired or renamed).
 */
export function demotionLapsed(
  claim: AliasClaim,
  entry: Drone,
  index: ReadonlyMap<string, NameOwner[]>,
): string | undefined {
  if (!demotionInForce(claim)) return undefined;
  return nameOwner(claim.alias, entry, index)
    ? undefined
    : `no other entry is called "${claim.alias}" any more`;
}
