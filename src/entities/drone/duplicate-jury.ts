import { canonicalId } from "./identity-group";
import { catalogNames } from "./catalog-names";
import type { DuplicatePairStanding } from "./duplicate-standing";
import { JURY_WINDOW_MS, squash, type JuryReading } from "./identity-jury";
import { chooseKeeper, mergeGate, needsSupport, type MergeSupport } from "./merge-gate";
import { mentionsName } from "./name-key";
import type { Drone, DuplicateJuryRead } from "./types";

/**
 * The duplicate jury: two readers from different model families decide a possible-duplicate pair
 * the deterministic gate could not (docs/self-healing-identity-plan.md; the readers, the blind
 * question and the controls are identity-jury.ts's). Pure: the server
 * (shared/infra/identity/duplicate-jury.server.ts) reads the posts, asks the readers and writes.
 *
 * It acts only on agreement. Each reader must have earned a vote on the controls, answer the same
 * thing, and quote a sentence that is in a report it was shown:
 * - "same": the pair is merged through the merge gate, which still refuses on every hard block;
 *   the quotes become `MergeContext.jury`. Each quote must also name both entries, so a sentence
 *   about one system cannot carry a merge;
 * - "different": both entries are marked `distinctAuto`, which keeps the pair out of the duplicate
 *   suggestions and the merge gate, like an analyst's `distinctFrom`, which outranks it;
 * - "variant": nothing is written (the answer does not say which is the variant of which, and the
 *   relation loop needs a direction); the pair is counted;
 * - anything else: nothing, and the pair rests.
 */

export const DUPLICATE_JURY_ACTOR = "identity:duplicate-jury";
/** Pairs the readers are asked about in one run. */
export const DUPLICATE_JURY_PAIRS_PER_RUN = 5;
/** Pairs whose reports are fetched to pick those five (a pair read lately and unchanged is skipped). */
export const DUPLICATE_JURY_EXAMINE = 25;
/** Reports shown for one pair. */
export const DUPLICATE_JURY_POSTS = 4;
/** Reading notes kept per document. */
export const MAX_DUPLICATE_READS = 20;
/** A pair is not asked again within this long unless its reports changed. */
export const DUPLICATE_READ_WINDOW_MS = JURY_WINDOW_MS;

export const duplicatePairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The newest reading of a pair, from either entry (the note sits on the keeper's document). */
export function duplicateReadOf(a: Drone, b: Drone): DuplicateJuryRead | undefined {
  const key = duplicatePairKey(a.id, b.id);
  return [...(a.duplicateReads ?? []), ...(b.duplicateReads ?? [])]
    .filter((r) => r.pair === key)
    .sort((x, y) => y.at.localeCompare(x.at))[0];
}

/**
 * How long a pair a reader did not answer about waits, behind the pairs not read at all. Under a
 * day, so the next daily run asks again whatever second it starts on.
 */
export const UNANSWERED_RETRY_MS = 20 * 3_600_000;

/** Whether a reading still answers for the pair: recent, and read against the same reports. */
export function readIsFresh(
  read: DuplicateJuryRead | undefined,
  signature: string,
  now: number,
): boolean {
  if (!read || read.signature !== signature) return false;
  const at = Date.parse(read.at);
  // Left as it was because a reader failed: nobody has read the pair yet. ("no_reports" asks no
  // reader, and a new report changes the signature.)
  const unanswered = read.outcome === "rested" && Object.keys(read.answers).length < 2;
  return (
    !Number.isNaN(at) && now - at < (unanswered ? UNANSWERED_RETRY_MS : DUPLICATE_READ_WINDOW_MS)
  );
}

/** The pairs to look at, never-read first, then the longest since read; the pair key breaks ties. */
export function pairsOldestFirst(
  standings: readonly DuplicatePairStanding[],
): DuplicatePairStanding[] {
  const when = (p: DuplicatePairStanding) => {
    const t = Date.parse(duplicateReadOf(p.a, p.b)?.at ?? "");
    return Number.isNaN(t) ? -Infinity : t;
  };
  return standings
    .filter((p) => p.standing === "undecided")
    .sort(
      (x, y) =>
        when(x) - when(y) ||
        duplicatePairKey(x.a.id, x.b.id).localeCompare(duplicatePairKey(y.a.id, y.b.id)),
    );
}

/** A stable short hash of the report ids shown for a pair: a different set is new evidence. */
export function reportsSignature(ids: readonly string[]): string {
  let h = 2166136261;
  for (const c of [...new Set(ids)].sort().join(",")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

export interface PairPost {
  id: string;
  text: string;
}

const namesOf = (d: Drone) => catalogNames(d);
const mentionsAny = (text: string, names: readonly string[]) =>
  names.some((n) => mentionsName(text, n));

/**
 * The reports shown for a pair: those that name both entries first, then one naming each, so the
 * readers see both sides. Posts are the ones mentioning either entry; nothing else is read.
 */
export function pairPosts(
  a: Drone,
  b: Drone,
  found: readonly PairPost[],
  max = DUPLICATE_JURY_POSTS,
): PairPost[] {
  const [na, nb] = [namesOf(a), namesOf(b)];
  const seen = new Set<string>();
  const unique = found.filter((p) => !seen.has(p.id) && !!p.text && !!seen.add(p.id));
  const both = unique.filter((p) => mentionsAny(p.text, na) && mentionsAny(p.text, nb));
  const rest = unique.filter((p) => !both.includes(p));
  const onlyA = rest.filter((p) => mentionsAny(p.text, na));
  const onlyB = rest.filter((p) => !onlyA.includes(p));
  const out: PairPost[] = [...both];
  for (let i = 0; out.length < max && (i < onlyA.length || i < onlyB.length); i++) {
    if (i < onlyA.length) out.push(onlyA[i]!);
    if (out.length < max && i < onlyB.length) out.push(onlyB[i]!);
  }
  return out.slice(0, max);
}

/** The readers who agreed and the passages they quoted. */
export interface JuryAgreement {
  readers: string[];
  quotes: { postId: string; passage: string }[];
}

export type DuplicateVerdict =
  | ({ action: "merge" } & JuryAgreement)
  | ({ action: "distinct" } & JuryAgreement)
  | { action: "variant" }
  | { action: "rest"; why: string };

/** The post a reading's quote was copied from, or undefined: the quote was not in a report shown. */
function quoteSource(reading: JuryReading, posts: readonly PairPost[]) {
  if (!reading.quoted || !reading.quote) return undefined;
  const q = squash(reading.quote);
  return posts.find((p) => squash(p.text).includes(q));
}

/**
 * What the two readers' answers decide. Both must have earned a vote, give the same answer, and
 * quote a report that was shown. For "same" each quote must also name both entries.
 */
export function duplicateVerdict(
  readings: ReadonlyMap<string, JuryReading>,
  voters: readonly string[],
  posts: readonly PairPost[],
  a: Drone,
  b: Drone,
): DuplicateVerdict {
  if (voters.length < 2) return { action: "rest", why: "a reader has not earned a vote" };
  const given = voters.map((v) => [v, readings.get(v)] as const);
  if (given.some(([, r]) => !r)) return { action: "rest", why: "a reader gave no answer" };
  const answers = new Set(given.map(([, r]) => r!.answer));
  if (answers.size > 1) return { action: "rest", why: "the readers disagree" };
  const answer = given[0]![1]!.answer;
  if (answer === "unclear") return { action: "rest", why: "the reports do not settle it" };
  const quotes: { postId: string; passage: string }[] = [];
  for (const [, r] of given) {
    const post = quoteSource(r!, posts);
    if (!post) return { action: "rest", why: "a quote is not in the reports shown" };
    quotes.push({ postId: post.id, passage: r!.quote! });
  }
  if (answer === "variant") return { action: "variant" };
  if (
    answer === "same" &&
    !quotes.every((q) => mentionsAny(q.passage, namesOf(a)) && mentionsAny(q.passage, namesOf(b)))
  )
    return { action: "rest", why: "a quote does not name both entries" };
  const agreement = { readers: [...voters], quotes };
  return answer === "same"
    ? { action: "merge", ...agreement }
    : { action: "distinct", ...agreement };
}

/** The pair's two entries as the catalogue stands: their view entries, when they are still two. */
export function pairEntries(
  view: readonly Drone[],
  stored: readonly Drone[],
  idA: string,
  idB: string,
): { a: Drone; b: Drone } | undefined {
  const byId = new Map(stored.map((d) => [d.id, d]));
  const of = (id: string) => {
    const root = canonicalId(id, byId);
    return view.find((v) => v.id === root || (v.viewOf ?? []).includes(id));
  };
  const [a, b] = [of(idA), of(idB)];
  return a && b && a.id !== b.id ? { a, b } : undefined;
}

/** One mark on one entry: the pair's other id. */
const marks = (d: Drone | undefined, other: string) =>
  (d?.distinctAuto ?? []).filter((m) => m.with === other);

/** Whether either stored document carries a mark for this pair. */
export const isMarkedDistinct = (x: Drone | undefined, y: Drone | undefined) =>
  !!x && !!y && (marks(x, y.id).length > 0 || marks(y, x.id).length > 0);

/** The document without its marks for `other`; the same object when it had none. */
export function withoutDistinctMark(d: Drone, other: string, at: string): Drone {
  if (!marks(d, other).length) return d;
  const left = (d.distinctAuto ?? []).filter((m) => m.with !== other);
  const { distinctAuto, ...rest } = d;
  void distinctAuto;
  return { ...rest, ...(left.length ? { distinctAuto: left } : {}), updatedAt: at };
}

export interface MarkCheck {
  /** Why the mark no longer holds; undefined while it does. */
  withdraw?: string;
  /** The reports would be worth reading: only they could give the gate a strong reason. */
  needsReports: boolean;
}

/**
 * Whether a mark of "two systems" still stands. It goes when the two have become one entry (an
 * analyst merged them), and when, with the mark taken away, the merge gate passes: a shared
 * Wikidata item, a verified alias, the same name in another spelling, or two independent sources
 * stating the names equivalent (`support`, read by the caller). A block that is not the mark
 * (a numbered sibling, a relation, an analyst's word) keeps it where it is.
 */
export function checkDistinctMark(
  view: readonly Drone[],
  stored: readonly Drone[],
  idA: string,
  idB: string,
  at: string,
  support?: MergeSupport,
): MarkCheck {
  const pair = pairEntries(view, stored, idA, idB);
  if (!pair) return { withdraw: "the two entries are one entry now", needsReports: false };
  const without = stored.map((d) =>
    d.id === idA
      ? withoutDistinctMark(d, idB, at)
      : d.id === idB
        ? withoutDistinctMark(d, idA, at)
        : d,
  );
  const { keep, donor } = chooseKeeper(pair.a, pair.b);
  const ctx = { stored: without, ...(support ? { support } : {}) };
  const gate = mergeGate(keep, donor, ctx);
  if (gate.pass)
    return {
      withdraw: `the merge gate now has a strong reason: ${gate.reasons.join("; ")}`,
      needsReports: false,
    };
  return { needsReports: !support && needsSupport(keep, donor, ctx) };
}
