import type { AliasSupport } from "./alias-support";
import { aliasFold, isFamilyAlias, isGenericAlias, pluralIdentities } from "./alias-policy";
import { catalogNames } from "./catalog-names";
import { consensus } from "./consensus";
import { designationsApart } from "./designation";
import { duplicateGroups } from "./duplicates";
import { familyProposals } from "./family-audit";
import { phoneticKey } from "./name-key";
import { reapplyCheck } from "./reapply";
import { sameAttribute } from "./spec-engine";
import { isRelationActive } from "./system-hierarchy";
import type { AliasClaim, Drone, MergeAutoDecision } from "./types";
import { toleranceFor } from "@/entities/normalization/core-registry";
import { semanticKeyFor } from "@/entities/normalization/semantic";

/**
 * Whether two catalogue entries are one system, decided without an analyst (docs/self-healing-
 * identity-plan.md, section 3). Pure: the reports are read by the caller, which passes what they
 * say as `support`. A model's word is never a reason; every reason below reads the catalogue or the
 * reports. A hard block refuses; a caution lets the merge through but marks it, and the loop
 * applies at most one cautioned merge a run.
 *
 * Entries here are what readers see (`catalogueView`): one per merge group, so a pair is never
 * two entries of one group. The merge itself is a redirect on the donor's stored document.
 */

/** Joining more claims than this is a caution. */
export const CAUTION_CLAIMS = 200;
/** A group above this many members is a caution. */
export const CAUTION_MEMBERS = 4;
/** Sources that must state the two names equivalent (the alias loop's bar). */
export const MIN_NAME_SOURCES = 2;
/** The start of the blocks that two sources equating the names lift (needsSupport reads them). */
const NUMBERS_BLOCK = "the designations differ by number";
const MODEL_BLOCK = "one name is the bare base and the other a numbered model of it";
const FIGURES_BLOCK = "consensus figures differ";

export type MergeSupport = Pick<
  AliasSupport,
  "reports" | "equivalenceSources" | "rivalSources" | "quotes"
> & {
  /** Set when the reports were read under a verified alias of the donor, not its own name. */
  name?: string;
};

/**
 * The donor's names worth reading the reports under besides its own: verified aliases (an
 * analyst's confirmation outranks the status) that are not generic, not a family name, not a short
 * form of the donor's own name, not already one of the keeper's names, and claimed by no other
 * entry. Each one is a name the reports may use for the donor where its catalogue name is rare.
 * A transliteration counts ("Geran-2" for "Герань-2"): the archive search is literal, and the fold
 * is phonetic across scripts, so only the exact spelling of the donor's name is left out.
 */
export function donorSearchAliases(keep: Drone, donor: Drone): string[] {
  const ownFold = aliasFold(donor.name);
  const keepFolds = new Set(catalogNames(keep).map(aliasFold));
  const seen = new Set<string>([donor.name.trim().toLowerCase()]);
  const out: string[] = [];
  for (const c of donor.aliasClaims ?? []) {
    const verified = c.review ? c.review.verdict === "confirmed" : c.status === "verified";
    const fold = aliasFold(c.alias);
    const spelling = c.alias.trim().toLowerCase();
    if (!verified || !fold || seen.has(spelling) || keepFolds.has(fold)) continue;
    if (c.conflictWithDroneIds?.length) continue;
    if (isGenericAlias(c.alias) || isFamilyAlias(c.alias, [donor.name, donor.cyrillic])) continue;
    if (fold !== ownFold && ownFold.includes(fold)) continue;
    seen.add(spelling);
    out.push(c.alias);
  }
  return out;
}

export interface MergeEvidence {
  wikidata?: string;
  /** Independent sources that state the donor's name equivalent to one of the keeper's. */
  equivalenceSources: number;
  rivalSources: number;
  quotes: { postId: string; passage: string }[];
  /** The donor's name is a stored verified alias of the keeper. */
  storedAlias?: string;
  /** The donor's verified alias the equivalence was read under, when not its own name. */
  readUnder?: string;
  /** The entries' own names are one name in another spelling (the pair of spellings). */
  sameName?: string;
  /** The two readers of the identity jury and the reports they quoted, when the context had them. */
  jury?: { readers: string[]; quotes: { postId: string; passage: string }[] };
  claims: { keep: number; donor: number };
  /** How much the strong reasons rest on, to compare a later attempt with an earlier one. */
  evidenceCount: number;
}

export interface MergeDecision {
  pass: boolean;
  keepId: string;
  donorId: string;
  reasons: string[];
  blocks: string[];
  /**
   * The blocks among `blocks` that reports or time lift: numbered names no report equates,
   * consensus figures far apart, the cool-down after a withdrawn merge. They move with what is
   * filed under the two entries, so a reader of the blocks as "these two are held apart" (the
   * alias demotion) leaves them out; the rest are the catalogue's own word or an analyst's.
   */
  liftable: string[];
  cautions: string[];
  evidence: MergeEvidence;
}

export interface MergeContext {
  /** The stored documents, which hold the merge history a view hides. */
  stored: readonly Drone[];
  /** What the reports say about the two names. Absent counts as nothing found. */
  support?: MergeSupport;
  /** The time the cool-down after a withdrawal is read against (ms); the clock when absent. */
  now?: number;
  /**
   * What the identity jury's two readers found: reports that state the two are one system. A reason
   * only with two distinct readers and a quote; it never lifts the numbered-sibling or the figures
   * block (only two sources equating the names do) and always adds a caution.
   */
  jury?: { readers: string[]; quotes: { postId: string; passage: string }[] };
}

const claimCount = (d: Drone) => d.specs.reduce((n, s) => n + s.claims.length, 0);
const idsOf = (d: Drone) => d.viewOf ?? [d.id];

/** Which of the pair keeps its identity: more claims, then the older entry, then the lower id. */
export function chooseKeeper(a: Drone, b: Drone): { keep: Drone; donor: Drone } {
  const [ca, cb] = [claimCount(a), claimCount(b)];
  if (ca !== cb) return ca > cb ? { keep: a, donor: b } : { keep: b, donor: a };
  const [ta, tb] = [Date.parse(a.createdAt), Date.parse(b.createdAt)];
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb)
    return ta < tb ? { keep: a, donor: b } : { keep: b, donor: a };
  return a.id <= b.id ? { keep: a, donor: b } : { keep: b, donor: a };
}

export interface MergePair {
  a: Drone;
  b: Drone;
  /** Where the pair came from. These are not reasons to merge. */
  sources: string[];
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Pairs worth testing: duplicate suggestions, a shared Wikidata item, `same_as` proposals of the
 * system review, and the family audit's merge proposals. Never two entries of one group (a view
 * has one entry per group, so those cannot meet). Sorted by key, so a caller can rotate through
 * them without remembering where it stopped.
 */
export function mergeCandidates(view: readonly Drone[]): MergePair[] {
  const byAnyId = new Map<string, Drone>();
  for (const d of view) for (const id of idsOf(d)) byAnyId.set(id, d);
  const pairs = new Map<string, MergePair>();
  const add = (x: Drone | undefined, y: Drone | undefined, source: string) => {
    if (!x || !y || x === y || x.id === y.id) return;
    const key = pairKey(x.id, y.id);
    const hit = pairs.get(key);
    if (hit) {
      if (!hit.sources.includes(source)) hit.sources.push(source);
    } else pairs.set(key, { a: x, b: y, sources: [source] });
  };

  for (const g of duplicateGroups(view))
    for (let i = 0; i < g.drones.length; i++)
      for (let j = i + 1; j < g.drones.length; j++)
        add(g.drones[i], g.drones[j], `duplicate suggestion: ${g.reasons.join("; ")}`);

  const byWikidata = new Map<string, Drone[]>();
  for (const d of view)
    for (const id of wikidataIds(d)) byWikidata.set(id, [...(byWikidata.get(id) ?? []), d]);
  for (const [id, list] of byWikidata)
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) add(list[i], list[j], `Wikidata item ${id}`);

  for (const d of view)
    for (const r of d.identityReview?.relations ?? [])
      if (r.kind === "same_as" && r.otherId)
        add(d, byAnyId.get(r.otherId), "system review: same_as");

  for (const p of familyProposals(view))
    if (p.kind === "merge") add(byAnyId.get(p.keepId), byAnyId.get(p.mergeId), "family audit");

  return [...pairs.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([, p]) => p);
}

const wikidataIds = (d: Drone): string[] =>
  [d.reference?.wikidataId, ...(d.reference?.alsoIds ?? [])].filter((x): x is string => !!x);

/**
 * The marker of an earlier automatic merge of this pair that the system withdrew, newest first. It
 * sits on whichever stored document was the donor then, so both sides are searched.
 */
export function pastMerge(
  keep: Drone,
  donor: Drone,
  stored: readonly Drone[],
): MergeAutoDecision | undefined {
  const [keepMembers, donorMembers] = [membersOf(keep, stored), membersOf(donor, stored)];
  const keepIds = new Set(keepMembers.map((m) => m.id));
  const donorIds = new Set(donorMembers.map((m) => m.id));
  const found = [...keepMembers, ...donorMembers].flatMap((m) => {
    const past = m.mergeAuto;
    const other = keepIds.has(m.id) ? donorIds : keepIds;
    return past?.revokedAt && past.into && other.has(past.into) ? [past] : [];
  });
  return found.sort((x, y) => (y.revokedAt ?? "").localeCompare(x.revokedAt ?? ""))[0];
}

/** The stored documents behind a view entry. */
function membersOf(d: Drone, stored: readonly Drone[]): Drone[] {
  const ids = new Set(idsOf(d));
  const found = stored.filter((s) => ids.has(s.id));
  return found.length ? found : [d];
}

/** A designation split into its letters and its number groups: "Shahed-136" is shahed + [136]. */
export function designationOf(name: string): { stem: string; numbers: string[] } {
  const numbers = name.match(/\d+/g) ?? [];
  return { stem: phoneticKey(name.replace(/\d+/g, " ")), numbers };
}

/**
 * Two names that carry the same letters and different numbers (Shahed-136, Shahed-238): numbered
 * siblings, not one system. A name with no number never conflicts, and neither does a pair of
 * different letters (Geran-2 is Shahed-136).
 */
export function numbersConflict(namesA: readonly string[], namesB: readonly string[]): boolean {
  const fold = (s: string) => s.normalize("NFKC").toLowerCase().trim();
  const sameName = namesA.some((x) => namesB.some((y) => fold(x) === fold(y)));
  if (sameName) return false;
  for (const x of namesA)
    for (const y of namesB) {
      const [dx, dy] = [designationOf(x), designationOf(y)];
      if (!dx.stem || dx.stem !== dy.stem || !dx.numbers.length || !dy.numbers.length) continue;
      if (dx.numbers.join("-") !== dy.numbers.join("-")) return true;
    }
  return false;
}

const originOf = (d: Drone) => (d.origin && d.origin !== "??" ? d.origin.toUpperCase() : undefined);

/** Keys shorter than this are too common to say two names are one. */
const MIN_SAME_NAME_KEY = 5;

/**
 * The two entries' OWN names (name and Cyrillic name, never an alias) as one name in another
 * spelling: the same phonetic key, or keys that differ only in plural, of at least five characters
 * and with the same number groups. A pair the designation parse calls apart (numbered siblings, a
 * bare base and its model, a modification) is never "the same name". "AIM-120" and "AIM-120 AMRAAM"
 * are not one either: the added word reads as a modification, so only reports can say they are one.
 */
function sameNameSpelling(keep: Drone, donor: Drone): string | undefined {
  const own = (d: Drone) => [d.name, d.cyrillic ?? ""].filter(Boolean);
  if (designationsApart(own(keep), own(donor))) return undefined;
  for (const x of own(keep))
    for (const y of own(donor)) {
      const [kx, ky] = [phoneticKey(x), phoneticKey(y)];
      if (kx.length < MIN_SAME_NAME_KEY || ky.length < MIN_SAME_NAME_KEY) continue;
      if (designationOf(x).numbers.join("-") !== designationOf(y).numbers.join("-")) continue;
      if (kx === ky || pluralIdentities(kx).includes(ky)) return `"${x}" and "${y}"`;
    }
  return undefined;
}

/** Shorter added words are model letters and version marks ("NT", "MSE"), not nicknames. */
const MIN_NICKNAME = 4;

/**
 * One entry named by its designation and the other by the same designation with its nickname after
 * it, where the nickname is a verified alias of the first: FP-5, also known as Flamingo, and FP-5
 * Flamingo. The added word parses as a modification ("PAC-3 MSE"), but the catalogue itself says it
 * is another name of the whole system. Only a numbered name counts, and only a nickname without a
 * number: "Patriot" and "Patriot PAC-3" are a system and its missile.
 *
 * Two things say the added word tells systems apart instead, and nothing is concluded then: another
 * entry is the same designation with something else added (S-71 Kover beside S-71 Monochrom), or
 * another entry answers to the nickname too.
 */
function nicknamedSpelling(a: Drone, b: Drone, others: () => readonly Drone[]): string | undefined {
  const verified = (c: AliasClaim) =>
    c.review ? c.review.verdict === "confirmed" : c.status === "verified";
  for (const [plain, full] of [
    [a, b],
    [b, a],
  ] as const) {
    if (!/\d/.test(plain.name)) continue;
    const base = aliasFold(plain.name);
    const nickname = (plain.aliasClaims ?? []).find(
      (c) =>
        verified(c) &&
        !/\d/.test(c.alias) &&
        aliasFold(c.alias).length >= MIN_NICKNAME &&
        // Each folded alone: the script of the one must not decide how the other is read.
        base + aliasFold(c.alias) === aliasFold(full.name),
    );
    if (!nickname) continue;
    const nick = aliasFold(nickname.alias);
    const ambiguous = others().some((d) => {
      const own = [d.name, d.cyrillic ?? ""].filter(Boolean).map(aliasFold);
      return (
        own.some(
          (n) => n !== base + nick && n.startsWith(base) && !/^\d/.test(n.slice(base.length)),
        ) ||
        own.includes(nick) ||
        (d.aliasClaims ?? []).some((c) => verified(c) && aliasFold(c.alias) === nick)
      );
    });
    if (!ambiguous)
      return `"${full.name}" is "${plain.name}" with its alias "${nickname.alias}" added`;
  }
  return undefined;
}

/** Where a system comes from as far as is known: an analyst's confirmed country first. */
const knownOrigin = (d: Drone) => d.originReview?.origin?.toUpperCase() || originOf(d);

function originConflict(a: Drone, b: Drone): string | undefined {
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    const confirmed = x.originReview?.origin?.toUpperCase();
    const other = originOf(y);
    if (confirmed && other && confirmed !== other)
      return `${x.name} has an analyst-confirmed origin (${confirmed}) and ${y.name} is ${other}`;
  }
  return undefined;
}

/** A consensus figure the two sides hold far apart, on a measurement both have two sources for. */
function figuresDisagree(a: Drone, b: Drone): string | undefined {
  for (const sa of a.specs) {
    const sb = b.specs.find(
      (s) => sameAttribute(s, sa) && s.canonicalUnit === sa.canonicalUnit && s.unit === sa.unit,
    );
    if (!sb) continue;
    const [ca, cb] = [consensus(sa), consensus(sb)];
    if (ca.sources < 2 || cb.sources < 2 || ca.unconfirmed || cb.unconfirmed) continue;
    if (ca.median === undefined || cb.median === undefined) continue;
    const tol = toleranceFor(sa.semantic ?? semanticKeyFor(sa.key, sa.label));
    const allowed = Math.max(tol.abs, tol.rel * Math.max(Math.abs(ca.median), Math.abs(cb.median)));
    if (Math.abs(ca.median - cb.median) > allowed)
      return `${sa.label || sa.key}: ${ca.display} against ${cb.display}`;
  }
  return undefined;
}

/**
 * The decision for one pair, `keep` keeping its identity. `keep` and `donor` are view entries; for
 * a merge that is already applied, pass the view as it would be without that redirect.
 */
export function mergeGate(keep: Drone, donor: Drone, ctx: MergeContext): MergeDecision {
  const keepMembers = membersOf(keep, ctx.stored);
  const donorMembers = membersOf(donor, ctx.stored);
  const keepIds = new Set(keepMembers.map((m) => m.id));
  const donorIds = new Set(donorMembers.map((m) => m.id));
  const support = ctx.support;
  const reasons: string[] = [];
  const blocks: string[] = [];
  const liftable: string[] = [];
  const lifts = (block: string) => {
    blocks.push(block);
    liftable.push(block);
  };
  const cautions: string[] = [];

  // Strong reasons.
  const shared = wikidataIds(keep).find((id) => wikidataIds(donor).includes(id));
  if (shared) reasons.push(`both are Wikidata item ${shared}`);
  const equivalence = support && support.rivalSources === 0 ? support.equivalenceSources : 0;
  const statedName = support?.name ?? donor.name;
  if (equivalence >= MIN_NAME_SOURCES)
    reasons.push(
      `${equivalence} independent sources state "${statedName}"${
        support?.name ? ` (a verified alias of ${donor.name})` : ""
      } and the entry's names equivalent`,
    );
  // A stored verified alias, not the synthetic claim a view adds for a donor's own name. One already
  // flagged as another entry's name is the question, not the answer: LOCUST X3 carried "LOCUST®
  // Laser Weapon System", the older system's own name, from the seed, flagged as a conflict.
  const donorNames = new Set([donor.name, donor.cyrillic ?? ""].filter(Boolean).map(aliasFold));
  const storedAlias = keepMembers
    .flatMap((m) => m.aliasClaims ?? [])
    .find(
      (c) =>
        (c.review
          ? c.review.verdict === "confirmed"
          : c.status === "verified" && !c.conflictWithDroneIds?.length) &&
        donorNames.has(aliasFold(c.alias)),
    );
  if (storedAlias)
    reasons.push(
      `"${storedAlias.alias}" is a verified alias of ${keep.name}, and the donor's name`,
    );
  // The same name in another spelling is a reason when both countries are one, and a reason with a
  // caution when one is unknown. Two known countries that differ say nothing: two nations can use
  // one name, so that pair is left undecided, never refused. (No report says "Lancet-3, also known
  // as Ланцет-3": it is one name, so there is nothing to read.)
  const nicknamed = nicknamedSpelling(keep, donor, () =>
    ctx.stored.filter((d) => !keepIds.has(d.id) && !donorIds.has(d.id)),
  );
  const spelling = nicknamed ?? sameNameSpelling(keep, donor);
  const [originKeep, originDonor] = [knownOrigin(keep), knownOrigin(donor)];
  const sameName =
    spelling && (!originKeep || !originDonor || originKeep === originDonor) ? spelling : undefined;
  if (sameName)
    reasons.push(
      `the entries' own names are one name in another spelling (${sameName}), ${
        originKeep && originDonor ? `both from ${originKeep}` : "an origin is unknown"
      }`,
    );
  const jury =
    ctx.jury && new Set(ctx.jury.readers).size >= 2 && ctx.jury.quotes.length > 0
      ? ctx.jury
      : undefined;
  if (jury)
    reasons.push(
      "two readers of different model families, each within its control budget, found reports that state the two are one system",
    );

  const evidence: MergeEvidence = {
    ...(shared ? { wikidata: shared } : {}),
    equivalenceSources: support?.equivalenceSources ?? 0,
    rivalSources: support?.rivalSources ?? 0,
    quotes: support?.quotes ?? [],
    ...(storedAlias ? { storedAlias: storedAlias.alias } : {}),
    ...(support?.name ? { readUnder: support.name } : {}),
    ...(sameName ? { sameName } : {}),
    ...(jury ? { jury: { readers: [...new Set(jury.readers)], quotes: jury.quotes } } : {}),
    claims: { keep: claimCount(keep), donor: claimCount(donor) },
    evidenceCount:
      equivalence + (shared ? 1 : 0) + (storedAlias ? 1 : 0) + (sameName ? 1 : 0) + (jury ? 1 : 0),
  };

  // Hard blocks.
  if (keep.systemClass === "family" || donor.systemClass === "family")
    blocks.push("a family entry is an umbrella over its variants and is never merged");
  else if (keep.systemClass && donor.systemClass && keep.systemClass !== donor.systemClass)
    blocks.push(`different kinds of system (${keep.systemClass}, ${donor.systemClass})`);
  for (const m of [...keepMembers, ...donorMembers]) {
    const other = keepIds.has(m.id) ? donorIds : keepIds;
    if ((m.distinctFrom ?? []).some((id) => other.has(id)))
      blocks.push(`${m.name} is marked as a different system`);
    if ((m.distinctAuto ?? []).some((x) => other.has(x.with)))
      blocks.push(`${m.name} is marked as a different system by the system's own review`);
    for (const r of m.relations ?? [])
      if (other.has(r.targetSystemId) && isRelationActive(r))
        blocks.push(`${m.name} has an active "${r.kind}" relation to the other entry`);
    if (m.variantOfId && other.has(m.variantOfId))
      blocks.push(`${m.name} is linked as a variant of the other entry`);
    if ((m.variantIds ?? []).some((id) => other.has(id)))
      blocks.push(`${m.name} is linked to the other entry as its variant`);
    if (m.mergeReview?.verdict === "rejected" && other.has(m.mergeReview.with))
      blocks.push("an analyst rejected this merge");
  }
  // A merge the system withdrew returns by the shared re-apply rule (reapply.ts): more evidence than
  // it ever rested on, and its cool-down passed. The analyst's rejection is the block above.
  const past = pastMerge(keep, donor, ctx.stored);
  if (past) {
    const again = reapplyCheck(past, {
      evidence: evidence.evidenceCount,
      stoodOn: past.evidenceCount,
      at: ctx.now ?? Date.now(),
    });
    if (!again.ok) lifts(`an earlier merge of this pair was ${again.reason}`);
  }
  const [ka, kb] = [wikidataIds(keep), wikidataIds(donor)];
  if (ka.length && kb.length && !shared)
    blocks.push(`different Wikidata items (${ka[0]}, ${kb[0]})`);
  // Numbered siblings are the commonest trap, so the block lifts only on the equivalence reason's
  // own bar (two independent sources, no rival), never on one report or a shared Wikidata item.
  // Reports read under an alias lift it only when the alias is itself a numbered designation
  // ("Geran-2" for "Герань-2"): a nickname without a number can be the name siblings share.
  // The designations of the entries' own names (designation.ts), aliases left out: an alias is
  // what is being decided. A bare base and a numbered model of it are a family and its member,
  // which a variant relation records and reports equating them do not undo ("LOCUST" is said of
  // LOCUST X3 as loosely as "Lancet" of Lancet-3). Another modification (Lancet-3, Lancet-3M) is
  // a numbered sibling.
  const own = (d: Drone) => [d.name, d.cyrillic ?? ""].filter(Boolean);
  const apart = nicknamed && sameName ? undefined : designationsApart(own(keep), own(donor));
  if (apart === "base_and_model") blocks.push(MODEL_BLOCK);
  if (
    (numbersConflict(catalogNames(keep), catalogNames(donor)) ||
      apart === "different_model" ||
      apart === "different_modification") &&
    (equivalence < MIN_NAME_SOURCES || (support?.name && !/\d/.test(support.name)))
  )
    lifts(`${NUMBERS_BLOCK} and no report equates them`);
  const origin = originConflict(keep, donor);
  if (origin) blocks.push(origin);
  // A shared Wikidata item or a stored alias can name a family or a sibling variant; figures that
  // well-sourced consensus holds far apart say so. Only reports equating the names outweigh them.
  const figures = figuresDisagree(keep, donor);
  if (figures && equivalence < MIN_NAME_SOURCES)
    lifts(`${FIGURES_BLOCK}: ${figures}, and no report equates the names`);

  // Cautions.
  if (sameName && (!originKeep || !originDonor) && reasons.length === (jury ? 2 : 1))
    cautions.push("the same name, and an origin is unknown, so it may be two nations' systems");
  if (jury)
    cautions.push("merged on two readers' word, not on two independent sources equating the names");
  if (figures && equivalence >= MIN_NAME_SOURCES)
    cautions.push(`consensus figures differ: ${figures}`);
  if (keep.domain !== donor.domain && keep.domain !== "Multi" && donor.domain !== "Multi")
    cautions.push(`different domains (${keep.domain}, ${donor.domain})`);
  if (keep.flightProfile && donor.flightProfile && keep.flightProfile !== donor.flightProfile)
    cautions.push("different flight profiles");
  if (evidence.claims.keep + evidence.claims.donor > CAUTION_CLAIMS)
    cautions.push(`joins ${evidence.claims.keep + evidence.claims.donor} claims`);
  if (keepMembers.length + donorMembers.length > CAUTION_MEMBERS)
    cautions.push(`a group of ${keepMembers.length + donorMembers.length} entries`);

  const unique = (xs: string[]) => [...new Set(xs)];
  return {
    pass: reasons.length > 0 && blocks.length === 0,
    keepId: keep.id,
    donorId: donor.id,
    reasons,
    blocks: unique(blocks),
    liftable: unique(liftable),
    cautions,
    evidence,
  };
}

/**
 * Whether the decision needs the reports read. A pair already blocked needs none; one that has a
 * reason from the catalogue alone needs them only to rule out a numbered sibling.
 */
export function needsSupport(
  keep: Drone,
  donor: Drone,
  ctx: Pick<MergeContext, "stored">,
): boolean {
  const without = mergeGate(keep, donor, ctx);
  // The blocks that two sources equating the names lift: only they make the reports worth reading.
  const liftable = (b: string) => b.startsWith(NUMBERS_BLOCK) || b.startsWith(FIGURES_BLOCK);
  if (without.blocks.some((b) => !liftable(b))) return false;
  return without.reasons.length === 0 || without.blocks.some(liftable);
}
