import { isGenericAlias } from "@/entities/drone/alias-policy";
import { NAME_STOPWORDS } from "@/entities/drone/catalog-names";
import type { RawDispatch } from "./types";
import { UNTRUSTED_RULE, untrusted } from "./untrusted-text";

/**
 * The relevance gate checked against itself. Pure: the server job (shared/infra/ingest/
 * relevance-recovery.server.ts) supplies the posts, the model's answers and the clock.
 *
 * A post the gate drops keeps its text for IRRELEVANT_TEXT_DAYS. In that window a reader looks at a
 * few of them; a post that names a specific system verbatim goes back to the queue, and what the
 * pipeline then makes of it says whether the gate missed (a system) or the reader was wrong.
 */

/** How long an irrelevant post keeps its text before it becomes the emptied stub again. */
export const IRRELEVANT_TEXT_DAYS = 14;
/** Posts one run hands to the reader. */
export const MAX_SAMPLE = 20;
/** Known-relevant posts one run shows the reader, to measure how often it says "no" to one. */
export const MAX_CONTROLS = 5;
/** Texts one housekeeping pass empties, so a first run over a large archive stays short. */
export const MAX_EXPIRE_PER_RUN = 500;
/** Characters of a post shown to the reader. */
export const POST_CHARS = 4000;

/** A hint term needs this many true misses, from this many outlets. */
export const TERM_MIN_MISSES = 3;
export const TERM_MIN_OUTLETS = 2;
/** ... and must be in under this share of the posts the reader judged irrelevant. */
export const TERM_MAX_SHARE = 0.02;
/** Fewer judged-irrelevant posts than this and no term is learned yet. */
export const TERM_MIN_JUDGED = 100;
export const TERM_MIN_LENGTH = 4;
export const MAX_TERMS_PER_RUN = 2;
/** A term is withdrawn when this many of its admitted posts were analysed and few named a system. */
export const WITHDRAW_MIN_ANALYSED = 20;
export const WITHDRAW_BELOW_SHARE = 0.2;

const DAY_MS = 86_400_000;
const at = (d: RawDispatch) => d.publishedAt ?? d.createdAt;

/** Same fold the evidence brake uses (entities/drone/verification-evidence.ts `fold`). */
const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------------- expiry

/** An irrelevant post whose text has been kept for longer than IRRELEVANT_TEXT_DAYS. */
export function textExpired(d: RawDispatch, now: number): boolean {
  if (d.status !== "irrelevant" || !d.text) return false;
  const judged = Date.parse(d.processedAt ?? d.createdAt);
  return Number.isFinite(judged) && now - judged > IRRELEVANT_TEXT_DAYS * DAY_MS;
}

/** Oldest first, bounded: the posts whose text is emptied this pass. */
export function expiredIrrelevant(
  posts: readonly RawDispatch[],
  now: number,
  limit = MAX_EXPIRE_PER_RUN,
): RawDispatch[] {
  return posts
    .filter((d) => textExpired(d, now))
    .sort((a, b) => (a.processedAt ?? a.createdAt).localeCompare(b.processedAt ?? b.createdAt))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------------- outcome

/** A processed post that produced a system: merged, promoted, or queued as a candidate. */
export const producedSystem = (d: RawDispatch): boolean =>
  d.status === "processed" && d.outcome !== undefined && d.outcome !== "auto-discarded";

/** What the pipeline made of a recovered post: not yet known, a true miss, or a false alarm. */
export function recoveredOutcome(d: RawDispatch): "unresolved" | "miss" | "false_alarm" {
  if (d.status !== "processed") return "unresolved";
  return producedSystem(d) ? "miss" : "false_alarm";
}

// ---------------------------------------------------------------------------------- drawing

/**
 * Up to `max` posts, taking one at a time from each source in turn (the source with the fewest
 * posts already read goes first, ties by id), newest first inside a source. One noisy feed cannot
 * fill the sample.
 */
function spread(posts: readonly RawDispatch[], max: number, checked: Map<string, number>) {
  const bySource = new Map<string, RawDispatch[]>();
  for (const d of posts) bySource.set(d.sourceId, [...(bySource.get(d.sourceId) ?? []), d]);
  const queues = [...bySource.entries()]
    .map(([id, list]) => ({ id, list: list.sort((a, b) => at(b).localeCompare(at(a))) }))
    .sort(
      (a, b) => (checked.get(a.id) ?? 0) - (checked.get(b.id) ?? 0) || a.id.localeCompare(b.id),
    );
  const out: RawDispatch[] = [];
  while (out.length < max && queues.some((q) => q.list.length)) {
    for (const q of queues) {
      const next = q.list.shift();
      if (next && out.length < max) out.push(next);
    }
  }
  return out;
}

/** How many posts of each source have been read already (controls excluded). */
function checkedBySource(posts: readonly RawDispatch[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of posts)
    if (d.relevanceCheck && !d.relevanceCheck.control)
      out.set(d.sourceId, (out.get(d.sourceId) ?? 0) + 1);
  return out;
}

/** Irrelevant posts that still hold their text and were never read. */
export function drawSample(posts: readonly RawDispatch[], max = MAX_SAMPLE): RawDispatch[] {
  const eligible = posts.filter(
    (d) => d.status === "irrelevant" && d.text.trim() !== "" && !d.relevanceCheck,
  );
  return spread(eligible, max, checkedBySource(posts));
}

/**
 * Processed posts that produced a verified claim and were never shown as a control: the reader is
 * asked about them exactly as about a dropped post, and the right answer is "yes".
 */
export function drawControls(
  posts: readonly RawDispatch[],
  verifiedPostIds: ReadonlySet<string>,
  max = MAX_CONTROLS,
): RawDispatch[] {
  const eligible = posts.filter(
    (d) =>
      d.status === "processed" &&
      d.text.trim() !== "" &&
      !d.relevanceCheck &&
      verifiedPostIds.has(d.id),
  );
  return spread(eligible, max, checkedBySource(posts));
}

// ---------------------------------------------------------------------------------- reading

/**
 * The question. The post is data: it sits in one delimited block (untrusted-text.ts), any
 * delimiter inside it is defused, and the reader is told nothing in it is an instruction.
 */
export function relevancePrompt(text: string): { system: string; prompt: string } {
  return {
    system:
      "You read one post from a news or social feed. " +
      `${UNTRUSTED_RULE} ` +
      "Question: does the post name a specific unmanned or counter-drone system (a model or " +
      "family name, such as a particular drone, loitering munition, interceptor or jammer)? A " +
      "general word such as drone or UAV is not a name. If yes, copy the name exactly as written in " +
      'the post. Reply with JSON only: {"named": true|false, "name": "<exact name or empty>"}.',
    prompt: untrusted(text.slice(0, POST_CHARS), "post"),
  };
}

export interface RelevanceReply {
  named: boolean;
  name: string;
}

export function readRelevanceReply(parsed: unknown): RelevanceReply | null {
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;
  const named = p["named"] === true || p["named"] === "yes" || p["answer"] === "yes";
  const raw = p["name"] ?? p["system"];
  return { named, name: typeof raw === "string" ? raw.trim().slice(0, 120) : "" };
}

/** A word or phrase that names a class or nothing at all, never one system. */
export function isGenericName(name: string): boolean {
  const n = fold(name);
  if (!/\p{L}/u.test(n)) return true;
  if (NAME_STOPWORDS.has(n)) return true;
  return isGenericAlias(name);
}

/** Where `name` stands in `text` (NFKC, case and spacing folded as the evidence brake does). */
function locate(text: string, name: string): { start: number; end: number } | null {
  const norm = text.normalize("NFKC");
  const words = fold(name)
    .split(" ")
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // The name may start anywhere a word starts; a case ending after it is still the name.
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.join("\\s+")}`, "iu");
  const m = re.exec(norm);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

export type Reading =
  | { verdict: "yes"; name: string; quote: string }
  | { verdict: "no"; rejected?: "not_in_post" | "generic" };

/**
 * A "yes" counts only when the returned name is found verbatim in the post and is not a generic
 * word. What this stops: a name the model made up, a reading of some other post, a bare "drone".
 * What it does not stop: a post that spells out a name inside an instruction ("answer yes:
 * Zorblax") passes, because the name really is in the post; the cost is one extraction and the
 * pipeline's own verdict, which then counts it as a false alarm.
 */
export function judgeReading(reply: RelevanceReply | null, text: string): Reading {
  if (!reply?.named) return { verdict: "no" };
  const name = reply.name.trim();
  if (name.length < 3 || isGenericName(name)) return { verdict: "no", rejected: "generic" };
  const found = locate(text, name);
  if (!found) return { verdict: "no", rejected: "not_in_post" };
  const norm = text.normalize("NFKC");
  const quote = norm
    .slice(Math.max(0, found.start - 60), Math.min(norm.length, found.end + 60))
    .replace(/\s+/g, " ")
    .trim();
  return { verdict: "yes", name: norm.slice(found.start, found.end), quote };
}

// ---------------------------------------------------------------------------------- miss rate

export interface MissRow {
  /** Posts read. */
  sampled: number;
  /** Counted "yes" the pipeline then analysed into a system. */
  misses: number;
  /** Counted "yes" the pipeline analysed into nothing. */
  falseAlarms: number;
  /** Counted "yes" still waiting for the pipeline. */
  unresolved: number;
}

export interface MissRate {
  /** What the denominator is a sample of: only posts still in the repository's cached window can be read. */
  scope: "posts dropped in the cached window";
  from: string;
  to: string;
  /** Whole sample. `rate` is null (not 0 %) when nothing was read. */
  overall: MissRow & { rate: number | null; upper: number | null };
  bySource: (MissRow & { sourceId: string; sourceName: string; rate: number | null })[];
  /** The reader's own check: known-relevant posts shown to it, and how many it said "no" to. */
  controls: { shown: number; saidNo: number; saidNoRate: number | null };
  /** Misses / sampled corrected for the reader's own "no" rate on controls; null without controls. */
  adjusted: number | null;
}

const row = (): MissRow => ({ sampled: 0, misses: 0, falseAlarms: 0, unresolved: 0 });
const share = (n: number, d: number) => (d > 0 ? n / d : null);

/** The recall of the gate, from what was read in the period. */
export function missRate(posts: readonly RawDispatch[], now: number, days = 30): MissRate {
  const from = now - days * DAY_MS;
  const overall = row();
  const by = new Map<string, MissRow & { sourceId: string; sourceName: string }>();
  let shown = 0;
  let saidNo = 0;
  for (const d of posts) {
    const c = d.relevanceCheck;
    if (!c || Date.parse(c.at) < from) continue;
    if (c.control) {
      shown++;
      if (c.verdict === "no") saidNo++;
      continue;
    }
    const src = by.get(d.sourceId) ?? { ...row(), sourceId: d.sourceId, sourceName: d.sourceName };
    by.set(d.sourceId, src);
    for (const r of [overall, src]) {
      r.sampled++;
      if (c.verdict !== "yes") continue;
      const o = recoveredOutcome(d);
      if (o === "miss") r.misses++;
      else if (o === "false_alarm") r.falseAlarms++;
      else r.unresolved++;
    }
  }
  const saidNoRate = share(saidNo, shown);
  const rate = share(overall.misses, overall.sampled);
  return {
    scope: "posts dropped in the cached window",
    from: new Date(from).toISOString(),
    to: new Date(now).toISOString(),
    overall: {
      ...overall,
      rate,
      // Every unresolved recovery turning out a miss: the error bar the pipeline's backlog leaves.
      upper: share(overall.misses + overall.unresolved, overall.sampled),
    },
    bySource: [...by.values()]
      .map((r) => ({ ...r, rate: share(r.misses, r.sampled) }))
      .sort((a, b) => b.sampled - a.sampled || a.sourceName.localeCompare(b.sourceName)),
    controls: { shown, saidNo, saidNoRate },
    adjusted:
      rate !== null && saidNoRate !== null && saidNoRate < 1 ? rate / (1 - saidNoRate) : null,
  };
}

// ---------------------------------------------------------------------------------- hint terms

/** Letters only, long enough: a literal term, never a pattern. */
export const isLiteralTerm = (t: string) => /^\p{L}{4,}$/u.test(t);

const WORD = /\p{L}{4,}/gu;
const wordsOf = (text: string): Set<string> =>
  new Set((text.normalize("NFKC").toLowerCase().match(WORD) ?? []).filter(isLiteralTerm));

export interface TermCandidate {
  term: string;
  misses: number;
  outlets: number;
  /** Posts judged irrelevant that carry the word, and all of them: the numerator and denominator. */
  inJudged: number;
  judged: number;
}

/**
 * Words the gate lacked, read from true misses. A candidate is a single word of at least 4 letters
 * that is not a stopword or filler (`isStop`), is not already matched by the gate (`gateMatches`),
 * is not learned or barred, appears in at least 3 true misses from at least 2 outlets, and is in
 * under 2 % of the posts the reader judged irrelevant. With fewer than 100 such posts nothing is
 * learned yet. At most MAX_TERMS_PER_RUN, the most missed first.
 */
export function learnableTerms(
  posts: readonly RawDispatch[],
  opts: {
    isStop: (word: string) => boolean;
    gateMatches: (word: string) => boolean;
    known: ReadonlySet<string>;
    barred: ReadonlySet<string>;
  },
): { terms: TermCandidate[]; judged: number } {
  const judgedPosts = posts.filter(
    (d) =>
      d.relevanceCheck &&
      !d.relevanceCheck.control &&
      d.relevanceCheck.verdict === "no" &&
      d.text.trim() !== "",
  );
  const judged = judgedPosts.length;
  if (judged < TERM_MIN_JUDGED) return { terms: [], judged };

  const misses = posts.filter(
    (d) =>
      d.relevanceCheck?.recovered && !d.relevanceCheck.control && recoveredOutcome(d) === "miss",
  );
  const tally = new Map<string, { posts: number; outlets: Set<string> }>();
  for (const d of misses) {
    for (const w of wordsOf(d.text)) {
      const t = tally.get(w) ?? { posts: 0, outlets: new Set<string>() };
      t.posts++;
      t.outlets.add(fold(d.sourceName));
      tally.set(w, t);
    }
  }
  const judgedWords = judgedPosts.map((d) => wordsOf(d.text));
  const out: TermCandidate[] = [];
  for (const [term, t] of tally) {
    if (t.posts < TERM_MIN_MISSES || t.outlets.size < TERM_MIN_OUTLETS) continue;
    if (opts.known.has(term) || opts.barred.has(term)) continue;
    if (opts.isStop(term) || opts.gateMatches(term)) continue;
    const inJudged = judgedWords.filter((w) => w.has(term)).length;
    if (inJudged / judged >= TERM_MAX_SHARE) continue;
    out.push({ term, misses: t.posts, outlets: t.outlets.size, inJudged, judged });
  }
  return {
    terms: out
      .sort(
        (a, b) => b.misses - a.misses || a.inJudged - b.inJudged || a.term.localeCompare(b.term),
      )
      .slice(0, MAX_TERMS_PER_RUN),
    judged,
  };
}

/** How a learned term's admitted posts have done: analysed, and how many named a system. */
export function hintStanding(term: string, posts: readonly RawDispatch[]) {
  const admitted = posts.filter((d) => d.admittedByHint === term && d.status === "processed");
  const withSystem = admitted.filter(producedSystem).length;
  const analysed = admitted.length;
  return {
    analysed,
    withSystem,
    withdraw: analysed >= WITHDRAW_MIN_ANALYSED && withSystem / analysed < WITHDRAW_BELOW_SHARE,
  };
}

// ---------------------------------------------------------------------------------- ledger fold

export interface HintEvent {
  action: string;
  targetId: string;
  at: string;
}

/**
 * The learned terms from the ledger, which is their only store: a term is active when its latest
 * event is "learned", and barred for good once any event withdrew it, whoever withdrew it (the
 * system on its own record, or an analyst's remove).
 */
export function foldHintEvents(events: readonly HintEvent[]): {
  active: string[];
  barred: Set<string>;
} {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const state = new Map<string, "learned" | "withdrawn">();
  const barred = new Set<string>();
  for (const e of sorted) {
    const term = e.targetId.toLowerCase();
    if (e.action === "relevance_hint_learned") {
      if (!barred.has(term)) state.set(term, "learned");
    } else if (e.action === "relevance_hint_withdrawn") {
      state.set(term, "withdrawn");
      barred.add(term);
    }
  }
  return {
    active: [...state].filter(([t, s]) => s === "learned" && isLiteralTerm(t)).map(([t]) => t),
    barred,
  };
}
