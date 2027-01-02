import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import { STARTING_SOURCE } from "@/entities/drone/starting-data";
import type {
  ClaimIssue,
  SpecClaim,
  VerificationCheck,
  VerificationKind,
} from "@/entities/drone/types";
import { effectiveVerdict } from "@/entities/drone/verification-check";
import { splitSourceLabel } from "@/shared/ui/source-label";

/**
 * How a claim with no post to show came into the catalogue, and the page it was read from when it
 * names one. The date is the day it came in, never a day anyone reported it. A claim with a post id is
 * asked about only once the archive has answered that it does not hold the post.
 */
export function noPostOrigin(claim: SpecClaim): { text: string; href?: string } {
  if (claim.sourceId) {
    const { url } = splitSourceLabel(claim.source);
    return { text: "The source post is no longer in the archive.", ...(url ? { href: url } : {}) };
  }
  if (claim.source === STARTING_SOURCE)
    return {
      text: "Starting data: the catalogue held this figure before it read any report. No outlet or date is known for it, and it does not count as a source.",
    };
  if (claim.kept)
    return { text: "Starting data: an analyst put this outlet and date back. No report is saved." };
  const on = claim.date ? ` on ${claim.date.slice(0, 10)}` : "";
  if (claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst")
    return { text: `Entered by an analyst${on}.` };
  const href = /^https?:\/\//i.test(claim.source) ? claim.source : undefined;
  if (href && claim.extractionEngine === "reference") {
    const site = /^https?:\/\/([^/]+\.)?wikidata\.org\//i.test(href) ? "Wikidata" : "Wikipedia";
    return { text: `Imported from ${site}${on}. No post reported it.`, href };
  }
  if (href) return { text: `Read from a web page an analyst pasted${on}. No post is saved.`, href };
  if (claim.evidence || claim.extractionEngine)
    return { text: `Read from text an analyst pasted${on}. No post is saved.` };
  return { text: "No source post is saved, and nothing says how this figure came in." };
}

/** Why a claim was ruled out, as the analyst reads it on the tag. */
export const ISSUE_LABEL: Record<ClaimIssue, string> = {
  value: "the figure is wrong",
  unit: "the unit or parse is wrong",
  system: "it is about another system",
  attribute: "it belongs to another attribute",
};

/** The same reasons as the buttons that pick them. */
export const ISSUE_BUTTON: Record<ClaimIssue, string> = {
  value: "Wrong figure",
  unit: "Wrong unit or parse",
  system: "About another system",
  attribute: "About another attribute",
};

/** What each deterministic check asks, in the reader's words. */
export const CHECK_LABEL: Record<VerificationKind, string> = {
  evidence_span: "Evidence in the source",
  unit_dimension: "Unit matches the attribute",
  bounds: "Figure is plausible",
  identity: "Evidence names this system",
  target: "Figure is for the attribute's target",
  value_in_quote: "Quote states the value",
  attribute_words: "The figure's words fit the attribute",
  ai_entailment: "AI read the source as saying this",
  cross_source: "Other sources agree",
  reference: "Matches the reference",
  image_text: "Quote is in the post's own words",
};

/**
 * A check as the claim's verdict counts it: a pass whose path is held (`effectiveVerdict`) is a
 * "?", not a ✓, because the claim it belongs to is unconfirmed.
 */
export const checkMark = (c: VerificationCheck) =>
  !c.applicable
    ? "·"
    : effectiveVerdict(c) === "pass"
      ? "✓"
      : effectiveVerdict(c) === "fail"
        ? "✕"
        : "?";

export const checkTone = (c: VerificationCheck) =>
  !c.applicable
    ? "text-muted-foreground"
    : effectiveVerdict(c) === "pass"
      ? "text-primary"
      : effectiveVerdict(c) === "fail"
        ? "text-destructive"
        : "text-muted-foreground";
