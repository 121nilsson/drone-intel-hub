import { ANALYST_SOURCE } from "./claim-review";
import type { ClaimVerification, SpecClaim, VerificationCheck } from "./types";
import { conclude } from "./verification-claim";

/**
 * A held pass path, as the stored verdicts carry it (docs/plans/verifier-paths.md, step 3). A path
 * is held by the nightly `verification:paths` loop; the hourly verification run applies the held
 * set to every machine claim with the functions below.
 *
 * Nothing is overwritten: the identity check of a claim on a held path gets `held: true` and keeps
 * its verdict, confidence, detail and rule. `conclude()` counts a held pass as uncertain, so the
 * claim is `unconfirmed` and goes to the second reader. Taking the marker off and concluding again
 * gives the stored verdict back exactly, without the post: identity cannot be redone without it,
 * and a claim whose post has left the archive is never re-verified.
 *
 * A claim is on path P when its identity check has rule P and the verdict `pass`. Read from the
 * identity check's own rule, never from `decidedBy`: for a claim another check holds uncertain,
 * `decidedBy` is that check's rule.
 */

/** The identity check of a stored verdict, if it has one. */
const identityOf = (v: ClaimVerification): VerificationCheck | undefined =>
  v.checks.find((c) => c.kind === "identity");

/**
 * The verdict with the held set applied: the identity check of a claim on a held path is marked, a
 * marker whose rule is not in the set is taken off. The same object comes back when nothing
 * changes, which is what lets a caller see that nothing needs writing. A verdict without rules
 * (written before `deterministic-28`) and a check that is not a pass are never touched.
 */
export function applyHeldSet(v: ClaimVerification, held: ReadonlySet<string>): ClaimVerification {
  const identity = identityOf(v);
  if (!identity?.rule) return v;
  const want = held.has(identity.rule) && identity.verdict === "pass" && identity.applicable;
  if (want === !!identity.held) return v;
  const checks = v.checks.map((c) => {
    if (c !== identity) return c;
    const { held: _off, ...rest } = c;
    return want ? { ...rest, held: true as const } : rest;
  });
  // `at` stays: the verdict was not recomputed, and the unmarked one must equal the stored one.
  const { decidedBy: _before, ...rest } = v;
  return { ...rest, ...conclude(checks), checks };
}

const isMachineClaim = (c: SpecClaim) =>
  c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

/** The claim with the held set applied to its verdict; an analyst's claim is never touched. */
export function applyHeldToClaim(claim: SpecClaim, held: ReadonlySet<string>): SpecClaim {
  if (!claim.verification || !isMachineClaim(claim)) return claim;
  const verification = applyHeldSet(claim.verification, held);
  return verification === claim.verification ? claim : { ...claim, verification };
}

/**
 * A fresh verdict for a claim, when no held set is known (the browser has no ledger): the marker
 * the stored verdict carried stays if the fresh one passes by the same path. Without this a
 * version bump run in the browser would strip markers it cannot know about, and the server's next
 * run would write them back.
 */
export function carryHeld(
  stored: ClaimVerification | undefined,
  fresh: ClaimVerification,
): ClaimVerification {
  const was = stored && identityOf(stored);
  if (!was?.held || !was.rule) return fresh;
  return applyHeldSet(fresh, new Set([was.rule]));
}

/**
 * Markers that stand where the held set does not allow them: on a check that is not the identity
 * check, on one that is not a pass, or on a rule outside the set. Right after an hourly run there
 * are none; the nightly invariants count them.
 */
export function strayMarkers(
  drones: readonly {
    id: string;
    specs: readonly { claims: readonly SpecClaim[] }[];
  }[],
  held: ReadonlySet<string>,
): { droneId: string; claimId: string; rule: string }[] {
  const out: { droneId: string; claimId: string; rule: string }[] = [];
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims) {
        const marked = c.verification?.checks.filter((k) => k.held);
        if (!marked?.length) continue;
        for (const k of marked) {
          const ok =
            k.kind === "identity" &&
            k.verdict === "pass" &&
            !!k.rule &&
            held.has(k.rule) &&
            isMachineClaim(c);
          if (!ok) out.push({ droneId: d.id, claimId: c.id ?? "", rule: k.rule ?? k.kind });
        }
      }
  return out;
}

/**
 * The state a verdict had before any hold, which is what the code said about the claim. Readers
 * that grade a producer of claims (an extraction model, a hint, a relevance filter, a rule) use
 * this: a held path moves every claim on it to uncertain, and that is the verifier's ruling on its
 * own paths, not something the producer did, so letting it move a producer's score would withdraw
 * a model route or a hint for what the model did not do. Readers that decide what an analyst may
 * trust (consensus, `claimGrade`, coverage, the second reader's queue, the audit draw) read
 * `verification.state`, which sees the hold.
 */
export function stateWithoutHolds(v: {
  state: ClaimVerification["state"];
  /** Absent on a reader's narrow view of a verdict: then there is no marker to look for. */
  checks?: readonly VerificationCheck[] | undefined;
}): ClaimVerification["state"] {
  if (!v.checks?.some((c) => c.held)) return v.state;
  return conclude(v.checks.map(({ held: _held, ...rest }) => rest)).state;
}
