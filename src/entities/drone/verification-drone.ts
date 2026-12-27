import type { ClaimVerification, Drone, SpecClaim } from "./types";
import { recheckBounds, sameVerification, verifyClaim } from "./verification-claim";
import { applyHeldSet, applyHeldToClaim, carryHeld } from "./verification-held";

const quoteFound = (v: ClaimVerification | undefined) =>
  v?.checks.some((c) => c.kind === "evidence_span" && c.verdict === "pass") ?? false;

export type ClaimTextResolver = (claim: SpecClaim) => string | undefined;

/**
 * Verify every claim of an entry, with each claim's own source text supplied by `textFor`.
 * `shouldVerify` lets the ingest path verify only the claims a post just added, so old claims
 * are not re-checked against another post's text. Claims the analyst entered are left untouched.
 *
 * `held` is the set of pass paths the nightly brake holds (verification-held.ts): given, it is
 * applied to every machine claim, a claim not re-verified included, and to a fresh verdict before it
 * is compared with the stored one, so a claim is written once. Not given (ingest, and the browser,
 * which has no ledger), the markers already on the claims stay as they are.
 */
export function verifyDrone(
  drone: Drone,
  textFor: ClaimTextResolver,
  catalog: readonly Drone[] = [],
  at = new Date().toISOString(),
  shouldVerify: (claim: SpecClaim) => boolean = () => true,
  /** What a model read in the claim's post images, apart from its text (`imageTextOf`). */
  imageFor?: ClaimTextResolver,
  held?: ReadonlySet<string>,
): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      if (!shouldVerify(claim)) {
        const marked = held ? applyHeldToClaim(claim, held) : claim;
        if (marked !== claim) specChanged = changed = true;
        return marked;
      }
      let verification = verifyClaim({
        drone,
        spec,
        claim,
        text: textFor(claim),
        imageText: imageFor?.(claim),
        catalog,
        at,
      });
      if (verification)
        verification = held
          ? applyHeldSet(verification, held)
          : carryHeld(claim.verification, verification);
      const stored = claim.verification;
      // A quote this verifier found in the post was there. Not finding it now says that the text at
      // hand is another one (a post cut or replaced since), which is nothing against the figure.
      if (
        stored?.verifierVersion === verification?.verifierVersion &&
        quoteFound(stored) &&
        !quoteFound(verification)
      ) {
        const marked = held ? applyHeldToClaim(claim, held) : claim;
        if (marked !== claim) specChanged = changed = true;
        return marked;
      }
      if (!verification || sameVerification(stored, verification)) return claim;
      specChanged = true;
      changed = true;
      // The same answer from the same verifier keeps its date, or a second look would read as work
      // done today (the cost report counts verdicts by it).
      const again =
        stored?.state === verification.state &&
        stored.verifierVersion === verification.verifierVersion;
      return { ...claim, verification: again ? { ...verification, at: stored.at } : verification };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/**
 * Redo the bounds check of every verified claim, for an entry whose flight profile changed. The
 * rest of each verdict is kept, so no post is needed and nothing else can move.
 */
export function recheckDroneBounds(drone: Drone, at = new Date().toISOString()): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      const verification = recheckBounds(drone, spec, claim, at);
      if (!verification) return claim;
      specChanged = changed = true;
      return { ...claim, verification };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/**
 * Verify only the claims a post just added, against that post's text.
 *
 * `held` is the held set of verifier pass paths (verification-held.ts), given by the server entry
 * of ingest only: a new claim on a held path is written held, so no loop reads it as verified for
 * the hour before the next verification run would mark it. Not given (the browser), nothing is
 * marked.
 *
 * `known` is the set of claim ids that existed before the write, so a merge never re-checks an
 * older claim against a newer post's text - a unit or an identity that fails there is a fact about
 * the wrong article, not about the claim. Claims without an id are new by definition.
 */
export function verifyNewClaims(
  drone: Drone,
  known: ReadonlySet<string>,
  text: string | undefined,
  catalog: readonly Drone[] = [],
  at = new Date().toISOString(),
  imageText?: string,
  held?: ReadonlySet<string>,
): Drone {
  return verifyDrone(
    drone,
    () => text,
    catalog,
    at,
    (claim) => !claim.id || !known.has(claim.id),
    imageText ? () => imageText : undefined,
    held,
  );
}
