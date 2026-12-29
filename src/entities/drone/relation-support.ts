import { catalogNames } from "./catalog-names";
import { foldName, positions, sourceCount, type SupportPost } from "./alias-support";
import { sentencesOf } from "./verification-evidence";
import type { IndependenceContext } from "./verification-sources";
import type { Drone } from "./types";

/**
 * Whether the archive itself says one system is a variant of another, so no analyst has to.
 *
 * Like an alias, a relation is judged by what the reports state. A sentence counts when it says it
 * in the way reports do, with the variant first: "The Geran-3 is a jet-powered variant of the
 * Geran-2", "Shahed-238, an upgraded version of Shahed-136". Two names side by side are a list and
 * never count. Evidence is counted per independent source, as for aliases.
 *
 * What blocks it: a source that says the same system is a variant of a different one, or that
 * says it the other way round (the parent a variant of the child). Either is a disagreement the
 * archive has not settled, and the relation stays a candidate.
 *
 * Pure. The archive read is the caller's; this takes the posts that mention the child.
 */

/** Distinct sources that must state the relation. */
export const MIN_RELATION_SOURCES = 2;
/** Distinct sources that may state a conflicting one. Any one blocks it. */
export const MAX_CONFLICT_SOURCES = 0;

/** Longest stretch between the two names that can still be one statement. */
const MAX_BETWEEN = 70;

/** What stands between the variant and its parent: "is a jet-powered variant of the". */
const VARIANT_BETWEEN =
  /^[\s,(–—-]*(?:(?:is|are|was|were|as|being)\s+)?(?:an?\s+|the\s+)?(?:[\p{L}-]+\s+){0,2}(?:variants?|versions?|derivatives?|developments?|upgrades?|modifications?|adaptations?|clones?|copies|copy)\s+(?:of|from)\s+(?:the\s+)?$/iu;

/** Whether the text between two names says the first is a variant of the second. */
export function statesVariant(between: string): boolean {
  if (between.length > MAX_BETWEEN) return false;
  return VARIANT_BETWEEN.test(between.toLowerCase().replace(/\s+/g, " "));
}

/** Whether `sentence` (folded) says a name of `child` is a variant of a name of `parent`. */
export function statesVariantOf(
  sentence: string,
  child: readonly string[],
  parent: readonly string[],
): boolean {
  for (const c of child.map(foldName).filter(Boolean))
    for (const p of parent.map(foldName).filter(Boolean)) {
      if (c === p) continue;
      for (const pc of positions(sentence, c))
        for (const pp of positions(sentence, p)) {
          if (pp < pc + c.length) continue;
          if (statesVariant(sentence.slice(pc + c.length, pp))) return true;
        }
    }
  return false;
}

export interface RelationSupport {
  /** Posts that name the child at all. */
  reports: number;
  /** Independent sources behind a sentence that says the child is a variant of the parent. */
  sources: number;
  /** Independent sources that say the child is a variant of another system, or the reverse. */
  conflictSources: number;
  quotes: { postId: string; passage: string }[];
}

export function relationSupport(
  child: Drone,
  parent: Drone,
  others: readonly Drone[],
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
): RelationSupport {
  const childNames = catalogNames(child);
  const parentNames = catalogNames(parent);
  // Folded once: a name is looked for in every sentence of up to 900 posts.
  const otherNames = [...new Set(others.flatMap((o) => catalogNames(o).map(foldName)))].filter(
    Boolean,
  );
  const stating: SupportPost[] = [];
  const conflicting: SupportPost[] = [];
  const quotes: RelationSupport["quotes"] = [];
  let reports = 0;
  for (const post of posts) {
    const sentences = sentencesOf(post.text).map(foldName);
    const naming = sentences.filter((s) =>
      childNames.some((n) => positions(s, foldName(n)).length),
    );
    if (!naming.length) continue;
    reports++;
    let states = false;
    let conflicts = false;
    // Every rule here needs the child's name. Holding the others against every system took about
    // six minutes for one pair, during which the server answered nobody.
    for (const sentence of naming) {
      if (statesVariantOf(sentence, childNames, parentNames)) {
        states = true;
        if (quotes.length < 3) quotes.push({ postId: post.id, passage: sentence });
      }
      if (statesVariantOf(sentence, parentNames, childNames)) conflicts = true;
      const named = otherNames.filter((n) => sentence.includes(n));
      if (statesVariantOf(sentence, childNames, named)) conflicts = true;
    }
    if (states) stating.push(post);
    if (conflicts) conflicting.push(post);
  }
  return {
    reports,
    sources: sourceCount(stating, ctx),
    conflictSources: sourceCount(conflicting, ctx, "blocker"),
    quotes,
  };
}

export interface NamedTogether {
  /** Independent sources that name the child at all. */
  child: number;
  /** Independent sources that name it and the parent in one sentence. */
  both: number;
}

/** How many independent sources ever name the two in one sentence, whatever they say of them. */
export function namedTogether(
  child: Drone,
  parent: Drone,
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
): NamedTogether {
  const [ofChild, ofParent] = [child, parent].map((d) => catalogNames(d).map(foldName));
  const named = (s: string, names: readonly string[]) =>
    names.some((n) => positions(s, n).length > 0);
  const naming = posts.flatMap((post) => {
    const sentences = sentencesOf(post.text)
      .map(foldName)
      .filter((s) => named(s, ofChild!));
    return sentences.length ? [{ post, both: sentences.some((s) => named(s, ofParent!)) }] : [];
  });
  return {
    child: sourceCount(
      naming.map((n) => n.post),
      ctx,
    ),
    both: sourceCount(
      naming.filter((n) => n.both).map((n) => n.post),
      ctx,
    ),
  };
}

export interface RelationGate {
  pass: boolean;
  reasons: string[];
}

/** The decision: enough independent sources state it, and none state a conflicting one. */
export function relationGate(support: RelationSupport): RelationGate {
  const reasons: string[] = [];
  if (support.sources < MIN_RELATION_SOURCES)
    reasons.push(`${support.sources}/${MIN_RELATION_SOURCES} independent sources state it`);
  if (support.conflictSources > MAX_CONFLICT_SOURCES)
    reasons.push(`${support.conflictSources} source(s) state a conflicting relation`);
  return { pass: reasons.length === 0, reasons };
}
