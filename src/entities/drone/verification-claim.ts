import { ANALYST_SOURCE } from "./claim-review";
import type {
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationCheck,
} from "./types";
import type { VerifierRule } from "./verification-rules";
import { evidenceCheck } from "./verification-evidence";
import { identityCheck } from "./verification-identity";
import { attributeSemantic } from "./spec-engine";
import { boundsCheck, unitCheck } from "./verification-measure";
import { independentSourceCount } from "./verification-sources";
import { targetCheck, valueCheck, wordsCheck } from "./verification-wording";
import { check, effectiveVerdict, VERIFIER_VERSION } from "./verification-check";
import { imageReaderOf } from "@/entities/dispatch/post-text";

/**
 * Verify one claim. Undefined means there is nothing to verify: a hand-entered analyst claim is
 * already the highest authority and is deliberately left without a machine verdict.
 */

export function verifyClaim(input: {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim;
  text?: string | undefined;
  /** Only what a model read in the post's images (`imageTextOf`); never part of `text`. */
  imageText?: string | undefined;
  catalog?: readonly Drone[];
  at?: string;
}): ClaimVerification | undefined {
  const { drone, spec, claim, catalog = [drone], at = new Date().toISOString() } = input;
  if (claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst") return undefined;

  // The post's own words come first. Only a quote they do not carry but the image text does makes
  // the claim an image claim: it is read on the joined text and can reach "uncertain" at most.
  let text = input.text;
  let evidence = evidenceCheck(claim, text, at);
  let fromImage = false;
  let reader: string | undefined;
  if (input.imageText && evidence.verdict !== "pass") {
    const joined = text?.trim() ? `${text}\n\n${input.imageText}` : input.imageText;
    const onJoined = evidenceCheck(claim, joined, at);
    if (onJoined.verdict === "pass") {
      text = joined;
      evidence = onJoined;
      fromImage = true;
      reader = imageReaderOf(input.imageText, claim.evidence?.trim() || claim.raw?.trim() || "");
    }
  }

  const checks = [
    evidence,
    unitCheck(spec, claim, at),
    boundsCheck(spec, claim, at, drone.flightProfile),
    identityCheck(drone, claim, text, catalog, at, attributeSemantic(spec)),
    targetCheck(spec, claim, text, at),
    valueCheck(claim, at),
    wordsCheck(spec, claim, text, at),
    ...(fromImage ? [imageTextCheck(at, reader)] : []),
  ];
  return {
    ...conclude(checks),
    checks,
    independentSources: independentSourceCount(spec, claim),
    verifierVersion: VERIFIER_VERSION,
    at,
  };
}

/**
 * The rule that decided the state. Which check decides is a matter of the verdicts only, never of
 * the hand-set confidences: a pass has none that is "weakest" in any way that holds across paths
 * (the target and attribute-word passes sit at 0.8, as `direct` does).
 *  1. The first failed applicable check, in check order: what rejected the claim.
 *  2. Else the first applicable uncertain one: what is holding it back.
 *  3. Else, for a verified claim, the identity check: which path said the figure is this system's.
 *     When identity is not applicable (no post and no quote), the first applicable check.
 * Absent when the chosen check carries no rule: a verdict written before `deterministic-28`, or one
 * whose bounds check alone was redone by `recheckBounds`.
 * A pass held by the path brake (`VerificationCheck.held`) counts as uncertain here, as everywhere
 * in `conclude`.
 */
function decidingRule(
  applicable: readonly VerificationCheck[],
  state: ClaimVerification["state"],
): VerifierRule | undefined {
  const failed = applicable.find((c) => c.verdict === "fail");
  if (failed) return failed.rule;
  const uncertain = applicable.find((c) => effectiveVerdict(c) === "uncertain");
  if (uncertain) return uncertain.rule;
  if (state !== "verified") return undefined;
  return (applicable.find((c) => c.kind === "identity") ?? applicable[0])?.rule;
}

/**
 * What a set of checks adds up to: the state, how sure it is, how much of it is settled, and the
 * rule that decided it. Exported for the test of that precedence, not for callers: a verdict is made
 * by `verifyClaim`.
 */
export function conclude(checks: readonly VerificationCheck[]) {
  const applicable = checks.filter((c) => c.applicable);
  const failed = applicable.find((c) => c.verdict === "fail");
  const state: ClaimVerification["state"] = failed
    ? "rejected"
    : applicable.length > 0 && applicable.every((c) => effectiveVerdict(c) === "pass")
      ? "verified"
      : "uncertain";
  const confidence =
    state === "rejected"
      ? 0
      : state === "verified"
        ? Math.min(...applicable.map((c) => c.confidence ?? 0.5))
        : Math.min(
            0.5,
            ...applicable
              .filter((c) => effectiveVerdict(c) === "uncertain")
              .map((c) => c.confidence ?? 0.3),
          );
  const coverage = applicable.length
    ? applicable.filter((c) => effectiveVerdict(c) !== "uncertain").length / applicable.length
    : 0;
  const decidedBy = decidingRule(applicable, state);
  return { state, confidence, coverage, ...(decidedBy ? { decidedBy } : {}) };
}

/**
 * The stored verdict with only its bounds check redone, for when what counts as plausible changed
 * (the analyst set a flight profile). Every other check keeps what it found: they read the post,
 * which this has no need of, and re-running them without it would only lower the evidence check.
 * Undefined when the claim has no verdict yet or its bounds are unchanged. A held marker on the
 * identity check stays on it: the checks are kept as they are and `conclude` reads the marker.
 */
export function recheckBounds(
  drone: Drone,
  spec: SpecAttribute,
  claim: SpecClaim,
  at: string,
): ClaimVerification | undefined {
  const stored = claim.verification;
  if (!stored || claim.source === ANALYST_SOURCE || claim.extractionEngine === "analyst")
    return undefined;
  const fresh = boundsCheck(spec, claim, at, drone.flightProfile);
  const old = stored.checks.find((c) => c.kind === "bounds");
  if (old && old.verdict === fresh.verdict && old.applicable === fresh.applicable) return undefined;
  const checks = old
    ? stored.checks.map((c) => (c === old ? fresh : c))
    : [...stored.checks, fresh];
  // Not spread over `stored`: a `decidedBy` the new checks no longer give must not survive.
  const { decidedBy: _before, ...rest } = stored;
  return { ...rest, ...conclude(checks), checks, at };
}

/** Same verdict, ignoring when it was computed. Keeps a stable catalogue from being rewritten. */
export function sameVerification(
  a: ClaimVerification | undefined,
  b: ClaimVerification | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.state === b.state &&
    a.confidence === b.confidence &&
    a.coverage === b.coverage &&
    a.decidedBy === b.decidedBy &&
    a.independentSources === b.independentSources &&
    a.verifierVersion === b.verifierVersion &&
    a.checks.length === b.checks.length &&
    a.checks.every((c, i) => {
      const d = b.checks[i];
      return (
        !!d &&
        c.kind === d.kind &&
        c.rule === d.rule &&
        c.verdict === d.verdict &&
        c.applicable === d.applicable &&
        c.confidence === d.confidence &&
        c.detail === d.detail &&
        c.reader === d.reader &&
        !!c.held === !!d.held
      );
    })
  );
}

/**
 * The quote is in text a model read from an image of the post and not in the post's own words:
 * one model's transcription is the only witness, so the claim cannot be better than uncertain. The
 * image reader's vote (image-vote.ts) is what lets it count as confirmed.
 */
function imageTextCheck(at: string, reader: string | undefined): VerificationCheck {
  return check({
    kind: "image_text",
    rule: "image_text.model_read",
    verdict: "uncertain",
    applicable: true,
    confidence: 0.3,
    detail:
      "the quote is in text a model read from an image of the post, not in the post's own words",
    // Who read it: the vote is the reader's own, so another model's standing never covers it.
    ...(reader ? { reader } : {}),
    at,
  });
}
