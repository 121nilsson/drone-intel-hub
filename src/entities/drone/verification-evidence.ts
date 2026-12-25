import type { SpecClaim, VerificationCheck } from "./types";
import { check } from "./verification-check";

/** How evidence is compared with a post: NFKC, case and whitespace folded. One definition for every reader. */
export const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export function evidenceCheck(
  claim: SpecClaim,
  text: string | undefined,
  at: string,
): VerificationCheck {
  const proof = claim.evidence?.trim() || claim.raw?.trim();
  if (!proof)
    return check({
      kind: "evidence_span",
      rule: "evidence_span.no_quote",
      verdict: "uncertain",
      applicable: true,
      confidence: 0.2,
      detail: "no quoted evidence to locate",
      at,
    });
  if (!text)
    return check({
      kind: "evidence_span",
      // The same three gaps as the detail below, in the same order of testing.
      rule: claim.sourceId
        ? "evidence_span.post_gone"
        : claim.extractionEngine === "reference"
          ? "evidence_span.reference_import"
          : "evidence_span.no_source_post",
      verdict: "uncertain",
      applicable: true,
      confidence: 0.2,
      // Three different gaps, told apart so the exception list points at the right fix: a post
      // pruned from the archive, a reference page that was never a post, and a claim written
      // without a link to the post it came from.
      detail: claim.sourceId
        ? "source post is not in the archive"
        : claim.extractionEngine === "reference"
          ? "reference import: there is no post to check against"
          : "the claim records no source post",
      evidence: proof,
      ...(claim.sourceId ? { sourceId: claim.sourceId } : {}),
      at,
    });
  const found = fold(text).includes(fold(proof));
  return check({
    kind: "evidence_span",
    rule: found ? "evidence_span.found" : "evidence_span.not_found",
    verdict: found ? "pass" : "fail",
    applicable: true,
    confidence: 1,
    detail: found
      ? "quoted evidence occurs in the source post"
      : "quoted evidence does not occur in the source post",
    evidence: proof,
    ...(claim.sourceId ? { sourceId: claim.sourceId } : {}),
    at,
  });
}

/**
 * A footnote mark right after a stop: "2,500 km.15", "engine.[15][16]". A bare number is one only
 * after a measure: "Gen.3", "block.3", "Sept.15" and "No.5" do not end a sentence, and a split there
 * would cut away the system the sentence is about.
 */
const FOOTNOTE = String.raw`(?:\d\s?(?:km|kg|mm|cm|m|ft|lbs?|mph|kph|km\/h|kts|hp|hours|meters|metres|км|кг|мм|см|м)[.!?…]\d{1,3}(?:,\d{1,3}){0,4}|\p{L}{2}[.!?…](?:\s?\[\d{1,3}\]){1,5})`;
const SENTENCE_BREAK = new RegExp(String.raw`(?<=[.!?…]|${FOOTNOTE})\s+(?=[\p{Lu}«"“])|\n+`, "u");

/**
 * Sentences of a post, split before folding (folding turns line breaks into spaces). A stop ends
 * a sentence only when a capital or an opening quote follows, so "1.5 km" and "approx. 2,000 km"
 * stay whole; a split that still lands inside a sentence is covered by the window pass below. A
 * footnote mark goes with the sentence it closes: a page that has them ("2,500 km.15 The Shahed-131
 * and ...") was read as one sentence about every system it names.
 */
export const sentencesOf = (text: string) => rawSentencesOf(text).map(fold);

/**
 * The same sentences as the post writes them. Index for index those of `sentencesOf`, so a passage's
 * `at` finds its capitals again: folding drops the one mark that tells a name from a common word.
 */
export const rawSentencesOf = (text: string) => text.split(SENTENCE_BREAK).filter((s) => fold(s));

/** The longest run of consecutive sentences a quote is looked for in (a spec list over lines). */
const MAX_WINDOW = 4;

/** Preceding sentences kept for prose anaphora, and upper bounds for short bullet/table lines. */
const MIN_PRECEDING = 4;
const MAX_PRECEDING = 8;
const MAX_PRECEDING_CHARS = 300;

/** A passage of the post that carries the quote, and its preceding context sentences/lines. */
export interface PassageWithContext {
  passage: string;
  /** Absent when the passage opens the post. */
  before?: string;
  /**
   * Preceding sentences or header/list lines before the passage, in document order (the last
   * element equals `before`). Preserves at least the preceding 4 sentences, and up to 8 short
   * lines within 300 characters so bullet lists and tables keep their enclosing header.
   */
  precedingSentences?: string[];
  /** True when earlier sentences exist in the post before `precedingSentences`. */
  windowTruncated?: true;
  /**
   * Where the passage stands in `sentencesOf(text)`: its first sentence and how many it spans.
   * A quote can occur more than once, and each occurrence is read at its own place.
   */
  at?: { index: number; sentences: number };
}

function precedingWindow(parts: readonly string[], index: number): string[] {
  const out: string[] = [];
  let chars = 0;
  for (let j = index - 1; j >= 0 && out.length < MAX_PRECEDING; j--) {
    const s = parts[j]!;
    if (out.length >= MIN_PRECEDING && chars >= MAX_PRECEDING_CHARS) break;
    out.push(s);
    chars += s.length;
  }
  return out.reverse();
}

/**
 * The passages of the post that carry the quote, found by containment on folded text - never by
 * character offsets, which folding shifts. A quote crossing a sentence or line boundary
 * ("...range of" / "2,000 km.") is looked for in the smallest run of consecutive sentences that
 * holds it. Empty when the quote is not in the post.
 */
export function evidencePassagesWithContext(text: string, quote: string): PassageWithContext[] {
  const needle = fold(quote);
  if (!needle) return [];
  const parts = sentencesOf(text);
  for (let size = 1; size <= Math.min(MAX_WINDOW, parts.length); size++) {
    const found: PassageWithContext[] = [];
    for (let i = 0; i + size <= parts.length; i++) {
      const window = parts.slice(i, i + size).join(" ");
      if (window.includes(needle)) {
        const precedingSentences = precedingWindow(parts, i);
        found.push({
          passage: window,
          at: { index: i, sentences: size },
          ...(i > 0 ? { before: parts[i - 1], precedingSentences } : {}),
          ...(precedingSentences.length < i ? { windowTruncated: true as const } : {}),
        });
      }
    }
    if (found.length) return found;
  }
  return [];
}

export function evidencePassages(text: string, quote: string): string[] {
  return evidencePassagesWithContext(text, quote).map((p) => p.passage);
}
