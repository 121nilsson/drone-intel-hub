import { attributedOrigins } from "@/entities/dispatch/attribution";
import { outletKey } from "@/entities/source/outlet-record";
import { scanInjection } from "@/entities/dispatch/injection-scan";
import { independentVoices, type IndependenceContext, type Voice } from "./verification-sources";
import { catalogNames } from "./catalog-names";
import { isFamilyAlias, isGenericAlias } from "./alias-policy";
import { sentencesOf } from "./verification-evidence";
import type { AliasClaim, Drone } from "./types";

/**
 * Whether the archive itself says an alias names a system, so no analyst has to.
 *
 * An alias decides which entry a report is filed under, so the test is about what the reports
 * state, not about what a model suggested. A passage counts only when it ties the alias to the
 * system in the way reports tie two names together: "Geran-2 (Shahed-136)", "Shahed-136, also
 * known as Geran-2". Two names in one sentence ("Lancet and Orlan-10 were seen") are a list, not
 * an equivalence, and never count. Evidence is counted per independent source: an outlet, or a
 * repost of another outlet's text, is one voice (verification-sources.ts).
 *
 * Pure. The archive read is the caller's; this takes the posts that contain the alias.
 */

/** Distinct sources that must tie the alias to the system. */
export const MIN_EQUIVALENCE_SOURCES = 2;
/** Distinct sources that may tie the alias to another system. Any one blocks it. */
export const MAX_RIVAL_SOURCES = 0;

/** The words reports use to say one name is another. Lists ("A, B", "A and B", "A or B") are not here. */
const MARKERS = new Set([
  "aka",
  "a.k.a.",
  "also known as",
  "also called",
  "known as",
  "called",
  "dubbed",
  "formerly",
  "він же",
  "відомий як",
  "також відомий як",
  "он же",
  "известный как",
  "также известный как",
  "именуемый",
]);

/** Longest stretch between the two names that can still be one statement. */
const MAX_BETWEEN = 40;

/** Whether the text between two names says they are one: "(", "/", or a marker word. */
export function statesEquivalence(between: string): boolean {
  if (between.length > MAX_BETWEEN) return false;
  const b = between.toLowerCase().replace(/\s+/g, " ").trim();
  if (b === "/" || b === "(" || b === "[") return true;
  const word = b
    .replace(/^[,;:–—-]\s*/, "")
    .replace(/^[([]\s*/, "")
    .trim();
  return MARKERS.has(word);
}

const isLetter = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);

/** Every position where `needle` stands as a whole word in `hay` (both already folded). */
export function positions(hay: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    if (!isLetter(hay[at - 1]) && !isLetter(hay[at + needle.length])) out.push(at);
  }
  return out;
}

export const foldName = (s: string) => s.normalize("NFKC").toLowerCase().trim();

/** Whether `sentence` (folded) ties `alias` to one of `names` in an equivalence statement. */
export function tiesAliasTo(sentence: string, alias: string, names: readonly string[]): boolean {
  const a = foldName(alias);
  for (const raw of names) {
    const n = foldName(raw);
    if (!n || n === a) continue;
    for (const pa of positions(sentence, a))
      for (const pn of positions(sentence, n)) {
        const [first, second, firstLen] =
          pa < pn ? ([pa, pn, a.length] as const) : ([pn, pa, n.length] as const);
        if (statesEquivalence(sentence.slice(first + firstLen, second))) return true;
      }
  }
  return false;
}

const tokensOf = (s: string) =>
  foldName(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Whether `inner` is a run of consecutive words of `outer`, and shorter. */
export function isRunOf(inner: string[], outer: string[]): boolean {
  if (!inner.length || inner.length >= outer.length) return false;
  for (let i = 0; i + inner.length <= outer.length; i++)
    if (inner.every((t, j) => outer[i + j] === t)) return true;
  return false;
}

/** Whether a name carries the alias's words as a run, equal or longer ("Hammer" in "AASM Hammer"). */
const carriesAlias = (alias: string[], name: string) => {
  const t = tokensOf(name);
  return alias.length > 0 && (isRunOf(alias, t) || alias.join(" ") === t.join(" "));
};

export interface SupportPost {
  id: string;
  /** The outlet's name, for counting independent sources. */
  outlet: string;
  text: string;
  contentHash?: string | undefined;
  /** Perceptual hashes of the post's evidence images: a shared photo only ever merges witnesses. */
  photos?: readonly string[] | undefined;
  publishedAt?: string | null | undefined;
  /** Outlet keys the post attributes its content to; read from the text when a context is given. */
  origins?: readonly string[] | undefined;
  /** The archive row carries an injection flag / an analyst cleared it; read when a context is given. */
  injectionFlagged?: boolean | undefined;
  injectionCleared?: boolean | undefined;
}

export interface AliasSupport {
  /** Posts that contain the alias at all. */
  reports: number;
  /** Independent sources behind a passage that ties the alias to this system. */
  equivalenceSources: number;
  /** Independent sources behind a passage that ties it to another catalogue system. */
  rivalSources: number;
  /** The other systems it was tied to, by id. */
  rivals: string[];
  /** Up to three passages that tie it to this system, with the post they are in. */
  quotes: { postId: string; passage: string }[];
  /**
   * Set when the alias is a shorter form of one of this system's own names ("Hammer" for "AASM
   * Hammer"), so that no report needs to say "Hammer (AASM Hammer)": it is then supported by
   * reports that use both forms, and `equivalenceSources` counts those.
   */
  shortFormOf?: string;
  /**
   * With `shortFormOf`: the independent sources that state the equivalence outright, which
   * `equivalenceSources` then exceeds by the ones that only use both forms.
   */
  statedSources?: number;
}

/**
 * How many independent sources stand behind these posts. Without a context an outlet and a text
 * are what count, as ever. With one, a post that attributes its content to another outlet is that
 * outlet's echo, outlets of one echo network are one, and (as a "witness", which an identity gate
 * needs two of) a source on probation is none; a "blocker" counts every group, so a source on
 * probation that contradicts a decision still stops it.
 */
export function sourceCount(
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
  role: "witness" | "blocker" = "witness",
): number {
  const voices: Voice[] = posts.map((p) => ({
    outlet: ctx ? outletKey(p.outlet) || foldName(p.outlet) || p.id : foldName(p.outlet) || p.id,
    contentHash: p.contentHash,
    photos: p.photos,
    publishedAt: p.publishedAt ?? undefined,
    origins: ctx ? (p.origins ?? attributedOrigins(p.text, p.outlet, ctx.resolver)) : p.origins,
    suspect:
      ctx && role === "witness"
        ? !p.injectionCleared && (!!p.injectionFlagged || scanInjection(p.text).length > 0)
        : false,
  }));
  if (ctx?.tally && role === "witness")
    posts.forEach((p, i) => {
      if (voices[i]!.suspect) ctx.tally!.suspectPosts.add(p.id);
      else if (ctx.gapOnly?.has(voices[i]!.outlet)) ctx.tally!.gapPosts.add(p.id);
    });
  return independentVoices(voices, ctx, role);
}

/**
 * What the posts that carry `alias` say about it. `own` are the names this system already answers
 * to (never the alias itself); `others` is the rest of the catalogue.
 */
export function aliasSupport(
  alias: string,
  own: readonly string[],
  others: readonly Drone[],
  posts: readonly SupportPost[],
  ctx?: IndependenceContext,
): AliasSupport {
  const a = foldName(alias);
  const ties: SupportPost[] = [];
  const rivalPosts: SupportPost[] = [];
  const rivals = new Set<string>();
  const quotes: AliasSupport["quotes"] = [];
  let reports = 0;
  for (const post of posts) {
    const parts = sentencesOf(post.text).filter((s) => positions(s, a).length > 0);
    if (!parts.length) continue;
    reports++;
    let tied = false;
    let rival = false;
    for (const sentence of parts) {
      if (tiesAliasTo(sentence, alias, own)) {
        tied = true;
        if (quotes.length < 3) quotes.push({ postId: post.id, passage: sentence });
      }
      for (const other of others) {
        if (tiesAliasTo(sentence, alias, catalogNames(other))) {
          rival = true;
          rivals.add(other.id);
        }
      }
    }
    if (tied) ties.push(post);
    if (rival) rivalPosts.push(post);
  }
  const base = {
    reports,
    equivalenceSources: sourceCount(ties, ctx),
    rivalSources: sourceCount(rivalPosts, ctx, "blocker"),
    rivals: [...rivals],
    quotes,
  };

  // A short form of the system's own name. The archive rarely states it, but it shows it: the same
  // reports use the short and the full name together. It must also be unambiguous: no other entry
  // answers to a name that carries those words, since then the short form is not this system's.
  const at = tokensOf(alias);
  const full = own.find((n) => isRunOf(at, tokensOf(n)));
  if (!full || (at.join("").length < 4 && !/\d/.test(alias))) return base;
  const rivalsByName = others.filter((o) => catalogNames(o).some((n) => carriesAlias(at, n)));
  for (const o of rivalsByName) rivals.add(o.id);
  const together: SupportPost[] = [];
  const fullName = foldName(full);
  for (const post of posts) {
    const text = foldName(post.text);
    const inFull = positions(text, fullName);
    if (!inFull.length) continue;
    const outside = positions(text, a).filter(
      (pos) => !inFull.some((f) => pos >= f && pos < f + fullName.length),
    );
    if (outside.length) together.push(post);
  }
  return {
    ...base,
    equivalenceSources: Math.max(base.equivalenceSources, sourceCount(together, ctx)),
    rivalSources: Math.max(base.rivalSources, rivalsByName.length ? 1 : 0),
    rivals: [...rivals],
    shortFormOf: full,
    statedSources: base.equivalenceSources,
  };
}

export interface AliasGate {
  pass: boolean;
  reasons: string[];
}

/** The decision: enough independent sources tie it to this system, and none to another. */
export function aliasGate(
  claim: Pick<AliasClaim, "alias" | "conflictWithDroneIds">,
  drone: Pick<Drone, "name" | "cyrillic">,
  support: AliasSupport,
): AliasGate {
  const reasons: string[] = [];
  if (isGenericAlias(claim.alias)) reasons.push("a class phrase, not one system's name");
  if (isFamilyAlias(claim.alias, [drone.name, drone.cyrillic]))
    reasons.push("a family name, not this system's");
  if (claim.conflictWithDroneIds?.length) reasons.push("it is another entry's own name");
  if (support.equivalenceSources < MIN_EQUIVALENCE_SOURCES)
    reasons.push(
      `${support.equivalenceSources}/${MIN_EQUIVALENCE_SOURCES} independent sources tie it to this system`,
    );
  if (support.rivalSources > MAX_RIVAL_SOURCES)
    reasons.push(`${support.rivalSources} source(s) tie it to another system`);
  return { pass: reasons.length === 0, reasons };
}
