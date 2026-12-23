import {
  notStated,
  propulsionIdFor,
  resolveTerm,
  termAppears,
  termRanges,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
  type TaxonomySetAsideReason,
  type TaxonomyTerm,
} from "@/entities/normalization/taxonomy";
import { outletKey } from "@/entities/source/outlet-record";
import { sourceCount, type SupportPost } from "./alias-support";
import { sentencesOf } from "./verification-evidence";
import type { IndependenceContext } from "./verification-sources";
import type { Drone } from "./types";

/**
 * The taxonomy loop's rules: when a propulsion string the lexicon does not know may be mapped onto
 * a term without an analyst, when the mapping is taken back, and when a candidate is set aside.
 *
 * Why it may run without an analyst: the gate is deterministic and reads the reports, never a
 * model. A string is mapped onto a term only when two independent sources write a word of that
 * term right next to the string ("Hirth 3503 two-stroke engine", "двухтактный двигатель Hirth
 * 3503"), no source writes another term there, and at least half of the string's use stands next to
 * a term, so it is a power plant's name and not a word that sometimes stands by one.
 * A mapping only adds an alias to an existing term (the loop never makes a new term), it fills only
 * a missing `propulsionId`, and its withdrawal takes the alias out and clears exactly the ids it
 * would have filled. The candidate keeps what the mapping rested on, and an analyst who undoes one
 * vetoes that term for the string for good.
 *
 * Only propulsion is mapped. An installation string is recorded only when two terms tie, so it is
 * left to an analyst.
 */

/** Independent sources a mapping needs. */
export const TAXONOMY_MIN_SOURCES = 2;
/**
 * How much of a string's use must stand next to a term (TermUse.share). Two sources are easily found
 * for an ordinary word: "nuclear" went to Piston on the diesel generators of a nuclear plant, at 5 %
 * of its use. Measured on the archive 2026-12-23: without the share 209 of 4,971 words would map,
 * with it at most 32 of 17,340 (rare ones, a few of them right). The engine names the reports settle
 * lie at 50 to 100 %; the maker PBS, at 29 %, does not map.
 */
export const TAXONOMY_MIN_SHARE = 0.5;
/** A mapping in force is kept down to this share, so one near the line does not come and go. */
export const TAXONOMY_KEEP_SHARE = 0.25;
/** Characters on each side of the string a term word must lie within: the next clause is another system. */
export const TAXONOMY_WINDOW = 40;
/** A mapping in force is read again after this long; an unsettled candidate is not looked at sooner. */
export const TAXONOMY_RECHECK_MS = 7 * 24 * 3_600_000;
/** A candidate only one outlet ever used is set aside after this long. */
export const TAXONOMY_SINGLE_SOURCE_MS = 30 * 24 * 3_600_000;
export const TAXONOMY_AUTO_CATEGORY = "taxonomy:auto";

/**
 * Words that say "a power plant" without saying which. A string made only of these (and numbers)
 * names nothing a sentence could settle, and mapping it would file every later string that
 * contains the word.
 */
const GENERIC = new Set([
  "engine",
  "engines",
  "motor",
  "motors",
  "power",
  "powered",
  "plant",
  "powerplant",
  "propulsion",
  "drive",
  "unit",
  "system",
  "type",
  "двигатель",
  "двигателя",
  "двигун",
  "двигуна",
  "мотор",
  "силовая",
  "силова",
  "установка",
  "привод",
]);

/** A string that names no power plant of its own: only generic words, numbers or too few letters. */
export function isGenericTerm(raw: string): boolean {
  const words = raw
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
  const telling = words.filter((w) => /\p{L}/u.test(w) && !GENERIC.has(w));
  return telling.join("").length < 3;
}

/** A candidate the loop and the page treat as open: not resolved and not set aside. */
export const isOpenCandidate = (c: TaxonomyCandidate): boolean =>
  c.status === "candidate" && !c.setAside;

/** A mapping the loop made that is still in force. */
export const autoMappingInForce = (c: TaxonomyCandidate): boolean =>
  c.status === "mapped" && !!c.auto && !c.auto.revokedAt;

// -- reading the reports ------------------------------------------------------------------------

export interface TermUse {
  /** Posts that carry the string at all. */
  posts: number;
  /**
   * How much of the string's use names a term next to it: the lower of the share of its posts and the
   * average of each outlet's share. So neither one outlet's many posts nor a few small outlets
   * decide it. A post flagged as an injection attempt carries the string and names nothing.
   */
  share: number;
  /** Independent sources per term, counted as witnesses (what a mapping needs two of). */
  sources: Record<string, number>;
  /** Every source per term, probation and gap-only outlets included (what blocks a mapping). */
  blockers: Record<string, number>;
  quotes: Array<{ postId: string; target: string; passage: string }>;
}

const excerpt = (s: string) => (s.length > 240 ? `${s.slice(0, 237)}...` : s);

/**
 * What the reports write next to `raw`: for each post, the terms a window of TAXONOMY_WINDOW
 * characters around the string names (the string itself taken out), counted per independent source.
 * A window that names two terms that do not rank names none.
 *
 * The aliases the loop added itself are not read: a mapping would otherwise be evidence for the next
 * one. "Land" was filed under Piston on "the land leg of the nuclear triad", because the loop had
 * filed "nuclear" there before.
 */
export function termUse(
  raw: string,
  taxonomy: string,
  posts: readonly SupportPost[],
  terms: readonly StoredTaxonomyTerm[],
  ctx?: IndependenceContext,
): TermUse {
  const evidence = withoutLoopAliases(terms);
  const perTerm = new Map<string, SupportPost[]>();
  const quotes: TermUse["quotes"] = [];
  let carrying = 0;
  const byOutlet = new Map<string, { posts: number; naming: number }>();
  for (const p of posts) {
    const seen = new Set<string>();
    let carries = false;
    for (const sentence of sentencesOf(p.text)) {
      for (const [start, end] of termRanges(sentence, raw)) {
        carries = true;
        const before = sentence.slice(Math.max(0, start - TAXONOMY_WINDOW), start);
        const after = sentence.slice(end, end + TAXONOMY_WINDOW);
        const id = resolveTerm(`${before} ${after}`, taxonomy, evidence).canonicalId;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        perTerm.set(id, [...(perTerm.get(id) ?? []), p]);
        if (quotes.length < 12)
          quotes.push({ postId: p.id, target: id, passage: excerpt(sentence) });
      }
    }
    if (!carries) continue;
    carrying++;
    const key = outletKey(p.outlet) || p.id;
    const outlet = byOutlet.get(key) ?? { posts: 0, naming: 0 };
    outlet.posts++;
    if (seen.size && (!p.injectionFlagged || p.injectionCleared)) outlet.naming++;
    byOutlet.set(key, outlet);
  }
  const sources: Record<string, number> = {};
  const blockers: Record<string, number> = {};
  for (const [id, list] of perTerm) {
    sources[id] = sourceCount(list, ctx, "witness");
    blockers[id] = sourceCount(list, ctx, "blocker");
  }
  const outlets = [...byOutlet.values()];
  const sum = (of: (o: (typeof outlets)[number]) => number) =>
    outlets.reduce((total, o) => total + of(o), 0);
  const share = outlets.length
    ? Math.min(sum((o) => o.naming) / carrying, sum((o) => o.naming / o.posts) / outlets.length)
    : 0;
  return { posts: carrying, share, sources, blockers, quotes };
}

// -- the decision -------------------------------------------------------------------------------

export interface TaxonomyGate {
  pass: boolean;
  target?: string;
  reasons: string[];
  blocks: string[];
}

/** Rounded down, so a share just under the line never reads as on it. */
export const percent = (share: number) => `${Math.floor(share * 100)} %`;

/**
 * The term the reports settle `use` on, if one: two witnesses, no other term with any source, and a
 * string that stands next to a term in at least `minShare` of its use.
 */
function settled(
  use: TermUse,
  minShare: number,
): { target?: string; reasons: string[]; blocks: string[] } {
  const ranked = Object.entries(use.sources).sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (!top || top[1] < TAXONOMY_MIN_SOURCES)
    return {
      reasons: [],
      blocks: [
        `${top?.[1] ?? 0} independent source(s) name a term next to it, ${TAXONOMY_MIN_SOURCES} needed`,
      ],
    };
  const rivals = Object.entries(use.blockers).filter(([id, n]) => id !== top[0] && n > 0);
  if (rivals.length)
    return {
      reasons: [],
      blocks: [
        `sources also name ${rivals.map(([id, n]) => `${id} (${n})`).join(", ")} next to it`,
      ],
    };
  if (use.share < minShare)
    return {
      reasons: [],
      blocks: [
        `only ${percent(use.share)} of its use names a known propulsion type next to it (${use.posts} posts), ${percent(minShare)} needed`,
      ],
    };
  return {
    target: top[0],
    reasons: [
      `${top[1]} independent sources name ${top[0]} next to it, none another term`,
      `${percent(use.share)} of its use names a known propulsion type there (${use.posts} posts)`,
    ],
    blocks: [],
  };
}

/** Whether the loop may map this candidate now. Things only the candidate decides come first. */
export function taxonomyGate(c: TaxonomyCandidate, use: TermUse | undefined): TaxonomyGate {
  const blocks: string[] = [];
  if (!isOpenCandidate(c)) blocks.push("not an open candidate");
  if (c.taxonomy !== "propulsion") blocks.push("only propulsion is mapped by the loop");
  if (notStated(c.rawTerm) || isGenericTerm(c.rawTerm)) blocks.push("names no power plant");
  if (blocks.length || !use) return { pass: false, reasons: [], blocks };
  const s = settled(use, TAXONOMY_MIN_SHARE);
  if (!s.target) return { pass: false, reasons: [], blocks: s.blocks };
  if (c.vetoed?.includes(s.target))
    return { pass: false, reasons: [], blocks: [`an analyst took it away from ${s.target}`] };
  return { pass: true, target: s.target, reasons: s.reasons, blocks: [] };
}

/** Whether a mapping in force still holds: the reports settle on the same term. */
export function mappingHolds(c: TaxonomyCandidate, use: TermUse): { holds: boolean; why: string } {
  const s = settled(use, TAXONOMY_KEEP_SHARE);
  if (s.target === c.auto?.target) return { holds: true, why: s.reasons.join("; ") };
  return {
    holds: false,
    why: s.target ? `the reports now name ${s.target}, not ${c.auto?.target}` : s.blocks.join("; "),
  };
}

/** Why the drain sets an open candidate aside now, if it does. */
export function setAsideReason(
  c: TaxonomyCandidate,
  now: number,
): TaxonomySetAsideReason | undefined {
  if (!isOpenCandidate(c)) return undefined;
  if (notStated(c.rawTerm)) return "not_stated";
  if (isGenericTerm(c.rawTerm)) return "generic";
  const first = Date.parse(c.firstSeen);
  if (c.occurrences < 2 && Number.isFinite(first) && now - first >= TAXONOMY_SINGLE_SOURCE_MS)
    return "single_source";
  return undefined;
}

/** Whether an open candidate is due a look: never looked at, seen again since, or a week on. */
export function dueForLook(c: TaxonomyCandidate, now: number): boolean {
  if (!c.checkedAt) return true;
  if (c.lastSeen > c.checkedAt) return true;
  return now - Date.parse(c.checkedAt) >= TAXONOMY_RECHECK_MS;
}

// -- the changes, each with its way back --------------------------------------------------------

export function withAutoMapping(
  c: TaxonomyCandidate,
  target: string,
  use: TermUse,
  at: string,
): TaxonomyCandidate {
  const { checkedAt: _checked, ...rest } = c;
  void _checked;
  return {
    ...rest,
    status: "mapped",
    resolvedCanonicalId: target,
    auto: {
      at,
      target,
      sources: use.sources[target] ?? 0,
      share: use.share,
      quotes: use.quotes
        .filter((q) => q.target === target)
        .slice(0, 3)
        .map(({ postId, passage }) => ({ postId, passage })),
      checkedAt: at,
    },
  };
}

/** Back to an open candidate, the mapping kept with when and why it was taken back. */
export function withdrawnMapping(
  c: TaxonomyCandidate,
  at: string,
  reason: string,
  by: "loop" | "analyst",
): TaxonomyCandidate {
  if (!c.auto) return c;
  const { resolvedCanonicalId: _id, ...rest } = c;
  void _id;
  return {
    ...rest,
    status: "candidate",
    auto: { ...c.auto, revokedAt: at, revokedReason: reason, revokedBy: by },
    ...(by === "analyst" ? { vetoed: [...new Set([...(c.vetoed ?? []), c.auto.target])] } : {}),
  };
}

/**
 * A mapping in force whose string the lexicon files under the same term without any alias of the
 * loop's, as when the name was added in code since. There is nothing left for the loop to take back.
 * Another of the loop's aliases does not count: that one may be withdrawn.
 */
export function lexiconCovers(c: TaxonomyCandidate, terms: readonly StoredTaxonomyTerm[]): boolean {
  if (!autoMappingInForce(c)) return false;
  return propulsionIdFor(c.rawTerm, withoutLoopAliases(terms)) === c.auto!.target;
}

/**
 * A string settled only because it contains the alias `raw` the loop had put on `target` ("Nuclear-
 * powered" through "nuclear"), open again now that the alias is gone; null when something else, or an
 * analyst, files it there.
 */
export function reopenedCandidate(
  c: TaxonomyCandidate,
  raw: string,
  target: string,
  without: readonly StoredTaxonomyTerm[],
): TaxonomyCandidate | null {
  if (c.status !== "mapped" || autoMappingInForce(c) || c.taxonomy !== "propulsion") return null;
  if (c.resolvedCanonicalId !== target || !termAppears(c.rawTerm, raw)) return null;
  if (propulsionIdFor(c.rawTerm, withoutLoopAliases(without)) === target) return null;
  const { resolvedCanonicalId: _id, ...rest } = c;
  void _id;
  return { ...rest, status: "candidate" };
}

/** Settled by the lexicon: mapped as before, and no longer a mapping of the loop's. */
export function settledByLexicon(c: TaxonomyCandidate): TaxonomyCandidate {
  const { auto: _auto, ...rest } = c;
  void _auto;
  return rest;
}

export const setAsideCandidate = (
  c: TaxonomyCandidate,
  reason: TaxonomySetAsideReason,
  at: string,
): TaxonomyCandidate => ({ ...c, setAside: { at, reason } });

/** An analyst's return, or a second outlet using a single-source string. */
export function returnedCandidate(c: TaxonomyCandidate): TaxonomyCandidate {
  const { setAside: _s, checkedAt: _c, ...rest } = c;
  void _s;
  void _c;
  return rest;
}

/**
 * The term with `raw` added as an alias the loop owns. An alias the term already has is left as
 * it is: one an analyst added stays the analyst's, and the loop's withdrawal never touches it.
 */
export function withAutoAlias(term: StoredTaxonomyTerm, raw: string): StoredTaxonomyTerm {
  if (term.aliases.some((a) => a.toLowerCase() === raw.toLowerCase())) return term;
  return {
    ...term,
    aliases: [...term.aliases, raw],
    autoAliases: [...(term.autoAliases ?? []), raw],
  };
}

/**
 * The term without `raw`, when the loop added it. An alias an analyst added (not in `autoAliases`)
 * is never taken out.
 */
export function withoutAutoAlias(term: StoredTaxonomyTerm, raw: string): StoredTaxonomyTerm {
  const key = raw.toLowerCase();
  if (!(term.autoAliases ?? []).some((a) => a.toLowerCase() === key)) return term;
  const autoAliases = (term.autoAliases ?? []).filter((a) => a.toLowerCase() !== key);
  return {
    ...term,
    aliases: term.aliases.filter((a) => a.toLowerCase() !== key),
    autoAliases,
  };
}

/** The terms without any alias the loop added: what the code and people say. */
export const withoutLoopAliases = (terms: readonly StoredTaxonomyTerm[]): StoredTaxonomyTerm[] =>
  terms.map((t) => (t.autoAliases ?? []).reduce(withoutAutoAlias, t));

/** The terms as they would be without the loop's alias `raw` on `target`. */
export function termsWithout(
  terms: readonly StoredTaxonomyTerm[],
  raw: string,
  target: string,
): StoredTaxonomyTerm[] {
  return terms.map((t) =>
    t.taxonomy === "propulsion" && t.canonicalId === target ? withoutAutoAlias(t, raw) : t,
  );
}

/** An entry whose missing propulsion id the mapping fills, or null. */
export function filledPropulsion(
  d: Drone,
  raw: string,
  target: string,
  terms: readonly TaxonomyTerm[],
): Drone | null {
  if (d.propulsionId || !d.propulsion || !termAppears(d.propulsion, raw)) return null;
  return propulsionIdFor(d.propulsion, terms) === target ? { ...d, propulsionId: target } : null;
}

/**
 * An entry whose propulsion id only the withdrawn alias gives it, cleared, or null. Nothing records
 * who set a stored id (category-repair.ts), so the test is the lexicon's: the id is the mapping's
 * target, the entry's string carries the alias, and without the alias the string no longer names
 * that term. No page lets an analyst set the id, so this clears only what the lexicon derived.
 */
export function clearedPropulsion(
  d: Drone,
  raw: string,
  target: string,
  without: readonly TaxonomyTerm[],
): Drone | null {
  if (d.propulsionId !== target || !d.propulsion || !termAppears(d.propulsion, raw)) return null;
  if (propulsionIdFor(d.propulsion, without) === target) return null;
  const { propulsionId: _id, ...rest } = d;
  void _id;
  return rest;
}
