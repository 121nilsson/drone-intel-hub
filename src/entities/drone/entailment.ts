import { INVISIBLE, suspectVoice } from "@/entities/dispatch/injection-scan";
import { UNTRUSTED_RULE, untrusted } from "@/entities/dispatch/untrusted-text";
import { catalogNames } from "./catalog-names";
import { cleanReading } from "./claim-reading";
import { ANALYST_SOURCE } from "./claim-review";
import { ENTAILMENT_INSTRUCTION } from "./entailment-instruction";
import { readerStance } from "./entailment-verdict";
import type {
  ClaimEntailment,
  Drone,
  EntailmentVerdict,
  SpecAttribute,
  SpecClaim,
  StoredEntailmentVerdict,
} from "./types";
import { fold } from "./verification";

/**
 * The second reader (get_human_out_of_the_loop_plan.md §4.3, step 5): a model that did not
 * extract the claim is asked whether the post states it.
 *
 * Pure. The prompt it builds withholds the extractor's quote and reasoning - shown them, a judge
 * agrees with them - and the reply it accepts must point at a passage the post really contains:
 * a reader that invents its evidence gets `uncertain`, not the verdict it asked for. In Phase 2
 * nothing acts on the verdict; it is measured against the human seed set first.
 */

/**
 * Bumping this asks the reader again about every claim it has answered. 2: claims numbered [n]
 * (a reader echoed "ref 1" and its answers were lost), and independence recorded per verdict.
 * 3: values asked with their unit (claimReading); "40" was asked where the post said 40 knots.
 * 4: values asked as the catalogue's clean reading (cleanReading), not the raw clipping ("ssia
 * Developing 800km/h"), and rules for the three mistakes the audit found: a neighbouring quantity
 * taken for the attribute, a vague descriptor taken for a value, a bound taken for an exact figure.
 * Measured on the audit before the change (human answer / reader verdict): no/supported 12,
 * yes/unsupported 16, yes/supported 184, no/unsupported 14, uncertain 21.
 * 5: "unsupported" split in two - contradicted (the text states another value, or another
 * system's) and not_found (the text does not say) - which the human audit needs apart: a reader
 * that opposes a claim the person confirmed is a different mistake in each case. Readings stored
 * as "unsupported" stay as written and are never re-read as either.
 * 6: the instruction rewritten as a full reader brief (entailment-instruction.ts): variant vs
 * platform, planned vs actual quantities, range kinds, qualifier boundaries, evidence rules.
 */
export const ENTAILMENT_VERSION = "entailment-6";

/** A short stable hash of a post's text (FNV-1a): a changed post is read again. */
export function textHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}

/**
 * Whether the reader has to be asked about this claim against this post. A reading also goes stale
 * when the claim itself changed under an unchanged post, and a reading written without a
 * fingerprint cannot be shown to describe the claim as it is now. A reading given on a cut post is
 * asked again once the reader would see the whole of it (`postLength`), since the window grew.
 */
export const needsEntailment = (
  claim: SpecClaim,
  hash: string,
  claimFingerprint: string,
  postLength?: number,
) =>
  claim.entailment?.version !== ENTAILMENT_VERSION ||
  claim.entailment.textHash !== hash ||
  claim.entailment.claimFingerprint !== claimFingerprint ||
  (claim.entailment.truncated === true && postLength !== undefined && postLength <= MAX_POST_CHARS);

/** Why a "supported" was not taken: the reader's passage is not in the post. */
const QUOTE_NOT_FOUND = "the passage the reader quoted is not in the post";

/**
 * A reading lost to its quote before the passage was kept (`missedSpan`). Up to 2026-12-22 the
 * comparison also failed a true copy that wrote ’ as ', and what the reader had quoted was not
 * stored, so the answer cannot be worked out again: the claim is asked once more. The new reading
 * either stands or keeps the passage that was missed, so no claim is due by this rule twice.
 */
export const lostQuote = (claim: SpecClaim) =>
  claim.entailment?.note === QUOTE_NOT_FOUND && claim.entailment.missedSpan === undefined;

/**
 * The posts one run tries, in order: those with a claim that was never read as it stands, then at
 * most `perRun` that are due only for a lost quote. `turn` moves on by one each run, so a post no
 * reader answers for does not keep the ones after it waiting.
 */
export function readingOrder<T extends { again: boolean }>(
  due: readonly T[],
  perRun: number,
  turn: number,
): T[] {
  const again = due.filter((p) => p.again);
  const start = again.length ? (turn * perRun) % again.length : 0;
  return [
    ...due.filter((p) => !p.again),
    ...[...again.slice(start), ...again.slice(0, start)].slice(0, perRun),
  ];
}

/** Whether a model may have extracted the claim. A heuristic or reference claim names no model. */
export const isAiExtracted = (c: Pick<SpecClaim, "extractionEngine">): boolean =>
  c.extractionEngine !== "heuristic" && c.extractionEngine !== "reference";

/** Neither an analyst's claim nor one without a post to read it against. */
export const isMachineClaim = (c: Pick<SpecClaim, "source" | "extractionEngine">): boolean =>
  c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

/**
 * A claim the checks verified that the second reader reads. All a reading can give one is a hold, so
 * one that could never be held is not read.
 */
export const readsVerified = (c: SpecClaim): boolean =>
  !!c.id &&
  !!c.sourceId &&
  isMachineClaim(c) &&
  c.verification?.state === "verified" &&
  c.extractionEngine !== "reference" &&
  !c.review &&
  !c.autoCorrection?.applied &&
  (!!c.model || !isAiExtracted(c)) &&
  !suspectVoice(c);

/**
 * The posts of confirmed claims in the order they are read, which is after everything that waits for
 * a reader. Two rows taken in turn, each with its newest first: the posts with no claim in
 * `contested`, and those with one, since a figure in doubt is where a hold tells a reader most. Taken
 * all before the others they held every new value back for two days or more (77 of 521 due posts on
 * 2026-12-31, about 33 read in 20 hours). An empty set leaves the newest first.
 */
export const confirmedOrder = <T extends { at: number; due: readonly { claim: { id: string } }[] }>(
  posts: readonly T[],
  contested: ReadonlySet<string>,
): T[] => {
  const newest = [...posts].sort((a, b) => b.at - a.at);
  const inDoubt = (p: T) => p.due.some((t) => contested.has(t.claim.id));
  const doubted = newest.filter(inDoubt);
  const others = newest.filter((p) => !inDoubt(p));
  return Array.from({ length: Math.max(doubted.length, others.length) }, (_, i) => [
    ...others.slice(i, i + 1),
    ...doubted.slice(i, i + 1),
  ]).flat();
};

/**
 * Claims asked about in one question. A post with more is asked about in several. The answer grows
 * with the claims: of the questions NVIDIA's reader answered from 2026-12-20 to 12-25, those with one
 * claim took 16 s on average (142), with three 37 s (38), with six 66 s (10), and a call ends at
 * 90 s. On 2026-12-25 it answered 21 of 24 questions of three claims from posts with five or more, in
 * 29 s at the median. The controls the votes are earned on carry one claim, so fewer is also closer to them.
 */
export const CLAIMS_PER_QUESTION = 3;

/** The questions a post's due claims are asked in, in their order; one that asks `alone` gets its own. */
export function questionsOf<T>(due: readonly T[], alone: (claim: T) => boolean): T[][] {
  const together = due.filter((t) => !alone(t));
  const out: T[][] = [];
  for (let i = 0; i < together.length; i += CLAIMS_PER_QUESTION)
    out.push(together.slice(i, i + CLAIMS_PER_QUESTION));
  return [...out, ...due.filter(alone).map((t) => [t])];
}

/** One claim as the reader sees it: no quote, no confidence, no rationale. */
export interface EntailmentQuestion {
  ref: string;
  system: string;
  /**
   * The other names the catalogue knows the system by (catalogNames): a Russian post that names
   * "Герань-2" names the entry called Shahed-136, and told only "Shahed-136" the reader would say
   * the figure belongs to another system.
   */
  aliases?: readonly string[];
  attribute: string;
  value: string;
}

/**
 * The question one claim is asked as. The real path and the verifier controls both build their
 * questions here, so a control differs from a real question in its value and nothing else.
 * `value` is the claim's clean reading unless a control passes its altered version, which it builds
 * from that same clean reading (verifier-controls.ts).
 */
export function entailmentQuestion(
  ref: string,
  drone: Drone,
  spec: SpecAttribute,
  claim: SpecClaim,
  value?: string,
): EntailmentQuestion {
  return {
    ref,
    system: drone.name,
    aliases: catalogNames(drone),
    attribute: spec.label,
    value: value ?? cleanReading(spec, claim),
  };
}

/** What one answer becomes once checked against the post. */
export interface EntailmentAnswer {
  verdict: EntailmentVerdict;
  span?: string;
  /** The passage a "supported" was given for, when the post does not contain it. */
  missedSpan?: string;
  note?: string;
}

/** A numeric character reference a feed left undecoded ("South Korea&#8217;s"). */
const CHARACTER_REFERENCE = /&#(?:(\d{1,7})|x([0-9a-f]{1,6}));/gi;
const decoded = (s: string) =>
  s.replace(CHARACTER_REFERENCE, (whole, dec?: string, hex?: string) => {
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    // The post is not ours: fromCodePoint throws on a number that is no character.
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

/**
 * `fold`, with the characters a reader retypes when it copies a passage read as one: the shapes of
 * an apostrophe, of a quotation mark and of a dash, characters that do not show, and a character
 * reference as the character it stands for. Each is one character for the same one, so every word,
 * figure and order of the passage must still be the post's. A passage with "..." for what it left
 * out does not match: two places joined say something about each other that the post may not.
 *
 * For the second reader's quote only. The extractor's quote is checked by `fold` as before.
 */
export const foldQuote = (s: string) =>
  fold(
    // Before fold: NFKC takes ´ and ″ apart into other characters.
    decoded(s)
      .replace(INVISIBLE, "")
      .replace(/[\u2018-\u201B\u02B9\u02BC\u2032`\u00B4]/g, "'")
      .replace(/[\u201C-\u201F\u00AB\u00BB\u2033]/g, '"')
      .replace(/[\u2010-\u2015\u2212]/g, "-"),
  );

/**
 * The reader is shown as much of the post as the extractor read (EXTRACT_PROMPT_CHARS in
 * openai-compatible-ai.ts). At 12,000 a figure the extractor found further down could never be
 * confirmed and stayed unconfirmed for good. Past it the reader cannot see, so on a cut post its
 * "not_found" is read as uncertain (readEntailmentReply). The whole post, not an excerpt around
 * the claim: a window would hide a contradiction stated elsewhere in it, and the sentence that
 * names the system a figure belongs to.
 */
export const MAX_POST_CHARS = 30_000;
/** Names listed per system; the catalogue keeps many spellings, and the first few carry it. */
const MAX_ALIASES = 6;

export function entailmentPrompt(
  post: string,
  questions: readonly EntailmentQuestion[],
): { system: string; prompt: string; truncated: boolean } {
  // The rule is appended here, not edited into the instruction: ENTAILMENT_VERSION stays, and the
  // controls are asked through this same builder.
  const system = `${ENTAILMENT_INSTRUCTION}\n\n${UNTRUSTED_RULE}`;
  const claims = questions
    .map((q) => {
      const also = (q.aliases ?? []).filter((a) => a !== q.system).slice(0, MAX_ALIASES);
      const names = also.length ? ` (also called ${also.map((a) => `"${a}"`).join(", ")})` : "";
      return `[${q.ref}] system "${q.system}"${names}, attribute "${q.attribute}", value "${q.value}"`;
    })
    .join("\n");
  const truncated = post.length > MAX_POST_CHARS;
  const text = truncated ? `${post.slice(0, MAX_POST_CHARS)} […]` : post;
  return { system, prompt: `TEXT:\n${untrusted(text, "post")}\n\nCLAIMS:\n${claims}`, truncated };
}

/**
 * What a reply may say. The legacy "unsupported" is not accepted from a model: it would put a
 * verdict into the ledger that no longer says which of the two mistakes it was.
 */
const VERDICTS: readonly EntailmentVerdict[] = [
  "supported",
  "contradicted",
  "not_found",
  "uncertain",
];

/**
 * Read the reply, one answer per asked ref. A claim the reply skips, a verdict it misspells, and a
 * "supported" whose passage is not in the post all become `uncertain`, with the reason noted, so
 * a careless reply can never raise a claim. On a post the reader saw only part of (`truncated`),
 * "not_found" also becomes `uncertain`: the figure may be in the part it was not shown. A
 * contradiction stands: what the reader did see already gave a different value.
 */
export function readEntailmentReply(
  reply: unknown,
  refs: readonly string[],
  post: string,
  truncated = false,
): Map<string, EntailmentAnswer> {
  const answers = new Map<string, EntailmentAnswer>();
  const list =
    reply && typeof reply === "object" && Array.isArray((reply as { answers?: unknown }).answers)
      ? ((reply as { answers: unknown[] }).answers as unknown[])
      : [];
  const folded = foldQuote(post);
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    // Refs are numbers; a reader that echoes "ref 1" or "[1]" still means 1. Only the first
    // number counts: joining every digit would read "1 of 13" as 113.
    const ref = /\d+/.exec(String(a["ref"] ?? ""))?.[0] ?? "";
    if (!refs.includes(ref) || answers.has(ref)) continue;
    const verdict = VERDICTS.find((v) => v === a["verdict"]);
    if (!verdict) {
      answers.set(ref, { verdict: "uncertain", note: "the reader gave no valid verdict" });
      continue;
    }
    const span = typeof a["span"] === "string" ? a["span"].trim().slice(0, 500) : "";
    const needle = foldQuote(span);
    const found = !!needle && folded.includes(needle);
    if (verdict === "supported" && !found)
      answers.set(ref, {
        verdict: "uncertain",
        ...(needle
          ? { note: QUOTE_NOT_FOUND, missedSpan: span }
          : { note: "the reader gave no passage" }),
      });
    else if (verdict === "not_found" && truncated)
      answers.set(ref, {
        verdict: "uncertain",
        note: "the post was longer than the reader was shown",
      });
    else answers.set(ref, { verdict, ...(found ? { span } : {}) });
  }
  for (const ref of refs)
    if (!answers.has(ref))
      answers.set(ref, { verdict: "uncertain", note: "the reader skipped it" });
  return answers;
}

/** A provider and the model it would answer with. */
export interface ReaderOption {
  provider: string;
  model: string;
}

/**
 * The first reader, in the order given, whose model extracted none of the claims it is asked
 * about. A model checking its own reading is not a second reader; none at all is better.
 */
/** Every model that extracted a claim: all that read its post, or the one it names. */
export const extractorModels = (claim: Pick<SpecClaim, "model" | "models">): string[] =>
  claim.models?.length ? claim.models : claim.model ? [claim.model] : [];

export function independentReader(
  options: readonly ReaderOption[],
  extractorModels: ReadonlySet<string>,
): ReaderOption | undefined {
  return options.find((o) => !extractorModels.has(o.model));
}

export function toEntailment(
  answer: EntailmentAnswer,
  reader: ReaderOption,
  hash: string,
  at: string,
  /** Whether the claim names the model that extracted it, so the reader is known to differ. */
  extractorKnown = true,
  /** What ties the verdict to this claim and this exact input (see ClaimEntailment). */
  provenance: { claimFingerprint: string; readerInputHash: string; truncated: boolean } = {
    claimFingerprint: "",
    readerInputHash: "",
    truncated: false,
  },
): ClaimEntailment {
  return {
    verdict: answer.verdict,
    independence: extractorKnown ? "checked" : "unknown",
    ...(answer.span ? { span: answer.span } : {}),
    ...(answer.missedSpan ? { missedSpan: answer.missedSpan } : {}),
    ...(answer.note ? { note: answer.note } : {}),
    provider: reader.provider,
    model: reader.model,
    textHash: hash,
    version: ENTAILMENT_VERSION,
    at,
    ...(provenance.claimFingerprint ? { claimFingerprint: provenance.claimFingerprint } : {}),
    ...(provenance.readerInputHash ? { readerInputHash: provenance.readerInputHash } : {}),
    ...(provenance.truncated ? { truncated: true } : {}),
  };
}

/** How the reader's verdicts line up with a person's answers on the same claims. */
export interface EntailmentAgreement {
  /** Reader said supported: how often the person agreed the post states it. */
  supported: { yes: number; no: number };
  /**
   * Reader opposed the claim, however it said so: the sum of the three kinds below, so a view that
   * only asks "did it support or oppose" does not have to add them up.
   */
  unsupported: { yes: number; no: number };
  /** The post states another value, or the figure of another system. */
  contradicted: { yes: number; no: number };
  /** The post does not say. */
  notFound: { yes: number; no: number };
  /** Written before the verdict was split in two; never counted as either of the others. */
  legacyUnsupported: { yes: number; no: number };
  /** Reader could not say. */
  uncertain: number;
}

export function entailmentAgreement(
  pairs: ReadonlyArray<{ human: "yes" | "no"; reader: StoredEntailmentVerdict }>,
): EntailmentAgreement {
  const out: EntailmentAgreement = {
    supported: { yes: 0, no: 0 },
    unsupported: { yes: 0, no: 0 },
    contradicted: { yes: 0, no: 0 },
    notFound: { yes: 0, no: 0 },
    legacyUnsupported: { yes: 0, no: 0 },
    uncertain: 0,
  };
  for (const { human, reader } of pairs) {
    const stance = readerStance(reader);
    if (stance === "supports") out.supported[human]++;
    else if (stance === "uncertain" || stance === null) out.uncertain++;
    else {
      out.unsupported[human]++;
      if (stance === "contradicts") out.contradicted[human]++;
      else if (stance === "absent") out.notFound[human]++;
      else out.legacyUnsupported[human]++;
    }
  }
  return out;
}
