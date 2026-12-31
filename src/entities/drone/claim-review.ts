import { SEARCHED_SOURCE_PREFIX } from "@/entities/dispatch/gap-collected";
import { normalizeQuantity } from "@/entities/normalization/units";
import { attributeSemantic } from "./spec-engine";
import { canonicalJsonStringify } from "./claim-fingerprint";
import type { ClaimReview, Drone, SpecAttribute, SpecClaim } from "./types";
import { effectiveVerdict } from "./verification-check";
import type { VerifierRule } from "./verification-rules";

/**
 * Analyst verdicts on individual spec claims. A verdict never deletes or rewrites the claim -
 * the report said what it said - it decides whether the claim still feeds the aggregate.
 */

/** Source line of a value an analyst entered by hand. */
export const ANALYST_SOURCE = "Analyst";

/**
 * A claim's identity by content rather than by object.
 *
 * The same report stating the same figure must produce the same fingerprint, so a verdict
 * survives a re-analysis that re-creates the claim object, and two claims that merely share a
 * value - the same number from two outlets - stay separate.
 */
export function claimFingerprint(c: SpecClaim): string {
  const ev = (c.evidence ?? c.raw ?? "").trim().slice(0, 80);
  return [c.source, c.sourceId ?? "", String(c.value), c.date, ev].join("|");
}

/**
 * Identity of a claim within its spec. New claims carry a stable `id`; older ones fall back to a
 * composite key enriched with an evidence fingerprint so two claims from the same source with the
 * same value and date but different evidence are reviewed independently.
 */
export function claimKey(c: SpecClaim): string {
  if (c.id) return c.id;
  return claimFingerprint(c);
}

export function specIdentity(spec: SpecAttribute): string {
  return canonicalJsonStringify([
    spec.key,
    attributeSemantic(spec),
    spec.label,
    spec.unit ?? null,
    spec.canonicalUnit ?? null,
  ]);
}

export function uniqueSpec(drone: Drone, key: string): SpecAttribute | undefined {
  const rows = drone.specs.filter((s) => s.key === key);
  return rows.length === 1 ? rows[0] : undefined;
}

export function locateClaim(drone: Drone, specKey: string, selected: SpecClaim) {
  const key = claimKey(selected);
  const matches = drone.specs.flatMap((spec) =>
    spec.claims.filter((claim) => claimKey(claim) === key).map((claim) => ({ spec, claim })),
  );
  const found = matches[0];
  return matches.length === 1 && found?.spec.key === specKey ? found : undefined;
}

/** Match both modern move links and legacy links, but never choose between copies. */
export function movedCopy(
  drone: Drone,
  targetKey: string,
  sourceKey: string,
  moveId?: string,
  sourceDroneId?: string,
) {
  const target = uniqueSpec(drone, targetKey);
  if (!target) return { state: "ambiguous" } as const;
  const found = drone.specs.flatMap((spec) =>
    spec.claims
      .filter(
        (claim) =>
          (moveId !== undefined && claim.movedFromMoveId === moveId) ||
          (claim.movedFrom === sourceKey && claim.movedFromDroneId === sourceDroneId),
      )
      .map((claim) => ({ spec, claim })),
  );
  if (!found.length) return { state: "absent", target } as const;
  const copy = found[0]!;
  if (
    found.length !== 1 ||
    copy.spec !== target ||
    copy.claim.movedFromDroneId !== sourceDroneId ||
    (copy.claim.movedFromMoveId && copy.claim.movedFromMoveId !== moveId)
  ) {
    return { state: "ambiguous" } as const;
  }
  return { state: "found", ...copy } as const;
}

/**
 * Give every stored claim a stable identity. Older catalogs and seed entries predate `SpecClaim.id`;
 * backfilling once at attach means two passages that happen to share source, value and evidence
 * still resolve to different claims. Returns the same object when every claim already has one.
 */
export function ensureClaimIds(drone: Drone): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      if (claim.id) return claim;
      specChanged = true;
      changed = true;
      return { ...claim, id: crypto.randomUUID() };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/**
 * Whether a claim feeds consensus and the other aggregates. The analyst's verdict wins in
 * both directions: a rejected claim is out even if the check backed it, and a confirmed one is
 * in even if the check called it an outlier. An applied correction comes next: an implausible
 * figure is out, and a unit slip counts at its corrected value even if the check, which saw the
 * slipped figure, called it an outlier. After those, a claim the deterministic checks rejected
 * (the quote is not in the post, the unit or bounds fail, the figure is another target's) is
 * out, and so is an uncertain one the second reader contradicted where its controls earn it an
 * objection (`readerObjects`). A claim they could not settle ("uncertain") is otherwise decided per
 * spec by `claimGrade`.
 */
export function claimCounts(c: SpecClaim): boolean {
  if (c.review) return c.review.verdict === "confirmed";
  if (c.autoCorrection?.applied) return c.autoCorrection.kind === "unit";
  if (c.verification?.state === "rejected") return false;
  if (readerObjects(c)) return false;
  return c.adjudication?.verdict !== "outlier";
}

/**
 * How firmly a counted claim stands. "confirmed": an analyst, an applied unit correction, a
 * passed verification, or a second reader holding a vote vouches for it. "unconfirmed": nothing
 * could settle it, the second reader holds what the checks passed (`readerHolds`), or a reader found
 * one occasion or a plan (`kindHolds`). "unchecked":
 * nothing has looked yet, which counts as before and never as confirmed (plan §14). Consensus lets unconfirmed claims stand only while nothing in the spec is
 * confirmed.
 */
export type ClaimGrade = "confirmed" | "unconfirmed" | "unchecked";

/**
 * Rules that say the value is no property of the system, whoever the sentence is about: no figure in
 * it, an ordered count, a programme's number, a carried thing's range, the
 * limits of a class of drones, the wrong end of a span, a muzzle velocity, a part's price, a radius, one
 * flight, a planned figure.
 * The second reader was built to settle whom a figure belongs to. Asked about these it answers that the post says so, which is true
 * and beside the point: it had confirmed ten such claims on 2026-12-25, all wrong ("less than 24
 * months" to build as endurance, 400 ordered missiles as a load).
 * `one_flight` was left out until 2026-12-30, and 19 of the 20 figures the vote had confirmed past it were
 * one flight's. `plan` is out on purpose: it reads the whole sentence, and 38 of 68 were right.
 * `identity.namesake` is here for the same reason: the reader is asked whether the post gives Orca
 * this figure, and it does, only of another maker's Orca. It had confirmed 11
 * of the 30 values the rule took back on 2026-12-28.
 * `identity.carried_or_own` is not here: whether the entry is a launcher is whose figure it is.
 */
const ABOUT_THE_FIGURE: ReadonlySet<string> = new Set<VerifierRule>([
  "attribute_words.no_figure",
  "attribute_words.sentence_tail",
  "attribute_words.traded_count",
  "attribute_words.program_figure",
  "attribute_words.programme_money",
  "attribute_words.planned_figure",
  "attribute_words.one_flight",
  "attribute_words.class_figure",
  "attribute_words.other_end",
  "attribute_words.muzzle_velocity",
  "attribute_words.part_price",
  "attribute_words.radius",
  "identity.carried",
  "identity.namesake",
]);

/**
 * Rules about whose figure it is that the reader's vote does not lift yet. Unlike the set above this is a
 * question the reader was built for, so it reads these claims, its answer is shown, and what it
 * contradicts leaves the count as elsewhere (`readerObjects`).
 * `identity.other_named` was a rejection until deterministic-38. Of 50 such claims read blind on 2026-12-29, 6
 * were another system's, and the reader had been wrong on 2 of 63 posts in controls with the same error
 * (`named_system` in real-error-controls.ts), which by its upper bound is 9.7 % and over the 5 % a vote
 * takes. The owner lets the vote through when two things hold (2026-12-30): two readers who do not see
 * the verdict find at most 5 % another system's among the claims it would confirm, and its record on those
 * controls is within 5 %. The first held on 2026-12-30 (none of 25). The second does not, and nothing reads it
 * yet, so the set is fixed. How it is opened, and what must close it again, is step 3a of
 * docs/plans/figure-context.md.
 */
const VOTE_CLOSED: ReadonlySet<string> = new Set<VerifierRule>(["identity.other_named"]);

const heldByOneOf = (c: SpecClaim, rules: ReadonlySet<string>): boolean =>
  !!c.verification?.checks.some(
    (k) => k.applicable && !!k.rule && rules.has(k.rule) && effectiveVerdict(k) === "uncertain",
  );

/** The claim is held by a rule no reader's vote lifts. */
export const heldForItsFigure = (c: SpecClaim): boolean => heldByOneOf(c, ABOUT_THE_FIGURE);

/** The claim is held by a rule the reader's vote is not let through for yet. */
export const voteClosed = (c: SpecClaim): boolean => heldByOneOf(c, VOTE_CLOSED);

/**
 * The second reader found the claim in the post and holds a vote where it did (reader-vote.ts).
 * Only a "supported" carries the vote, and not past a rule about the figure itself or one the vote is
 * closed for.
 */
export const readerVouches = (c: SpecClaim): boolean =>
  c.entailment?.vote === true &&
  c.entailment.verdict === "supported" &&
  !heldForItsFigure(c) &&
  !voteClosed(c);

/**
 * The second reader contradicted an uncertain claim, quoting the post, and holds an objection
 * where it did (reader-vote.ts): the claim is shown but not counted. Only a "contradicted" carries
 * it, because a figure the reader could not find is not a figure the post denies. It never reaches
 * a claim the checks verified or rejected, one an analyst ruled on, one with an applied correction,
 * or an analyst's or a reference's own entry.
 */
export const readerObjects = (c: SpecClaim): boolean =>
  c.entailment?.objection === true && contradicted(c) && c.verification?.state === "uncertain";

/** The second reader contradicted a machine's claim that nobody has ruled on, quoting the post. */
const contradicted = (c: SpecClaim): boolean =>
  c.entailment?.verdict === "contradicted" &&
  !!c.entailment.span &&
  !c.review &&
  !c.autoCorrection?.applied &&
  c.source !== ANALYST_SOURCE &&
  c.extractionEngine !== "analyst" &&
  c.extractionEngine !== "reference";

/** A claim the checks verified and the second reader contradicted: what a hold can rest on. */
export const readerCouldHold = (c: SpecClaim): boolean =>
  c.verification?.state === "verified" && contradicted(c);

/**
 * The second reader's hold on a verified claim (reader-hold.ts): it is unconfirmed, and still counts
 * as an unconfirmed figure does. Read from the claim as it is now, so a hold ends at once when its
 * reading or the verdict changes, before the run that takes the marker off.
 */
export const readerHolds = (c: SpecClaim): boolean =>
  !!c.readerHold &&
  !c.readerHold.releasedAt &&
  c.readerHold.claimFingerprint === c.entailment?.claimFingerprint &&
  readerCouldHold(c);

/**
 * A reader found the figure to be one occasion's or a plan's, and holds it (figure-kind.ts): it is
 * unconfirmed whoever confirmed it but an analyst, and still counts as an unconfirmed figure does.
 */
export const kindHolds = (c: SpecClaim): boolean =>
  !c.review &&
  !!c.figureKind?.heldAt &&
  !c.figureKind.releasedAt &&
  (c.figureKind.kind === "event" || c.figureKind.kind === "plan");

/** The quote is only in text a model read from an image of the post (verification `image_text`). */
export const fromImage = (c: SpecClaim): boolean =>
  !!c.verification?.checks.some((k) => k.kind === "image_text" && k.applicable);

/**
 * The image reader holds a vote for a figure read from an image: the vote is stamped, no analyst
 * ruled on the claim, and `image_text` is the only check left uncertain - a figure whose unit,
 * target or identity is also in doubt is not vouched for by a reader of letters.
 */
export const imageVouches = (c: SpecClaim): boolean =>
  fromImage(c) &&
  !!c.imageVote &&
  !c.review &&
  (c.verification?.checks ?? []).every(
    (k) => !k.applicable || effectiveVerdict(k) !== "uncertain" || k.kind === "image_text",
  );

export function claimGrade(c: SpecClaim): ClaimGrade {
  if (c.review?.verdict === "confirmed") return "confirmed";
  if (kindHolds(c)) return "unconfirmed";
  const grade = gradeOfChecks(c);
  // A page a search engine found can be written to be found: its figure waits for a known outlet.
  return grade === "confirmed" && isSearchOnly(c) ? "unconfirmed" : grade;
}

/** Whether a claim comes from a page only our own search knows, with nobody else vouching for it. */
export const isSearchOnly = (c: SpecClaim): boolean =>
  !!c.sourceId?.startsWith(SEARCHED_SOURCE_PREFIX) && !c.searchWitness;

/** Whether everything but a known outlet vouches for the claim. */
export const waitsForKnownOutlet = (c: SpecClaim): boolean =>
  c.review?.verdict !== "confirmed" &&
  !kindHolds(c) &&
  isSearchOnly(c) &&
  gradeOfChecks(c) === "confirmed";

function gradeOfChecks(c: SpecClaim): ClaimGrade {
  if (c.autoCorrection?.applied && c.autoCorrection.kind === "unit") return "confirmed";
  if (c.verification?.state === "verified") return readerHolds(c) ? "unconfirmed" : "confirmed";
  if (c.verification?.state === "uncertain") {
    // The second reader reads `text` only, so it never confirms a figure a model's transcription
    // alone carries: that takes the image reader's own vote.
    if (fromImage(c)) return imageVouches(c) ? "confirmed" : "unconfirmed";
    return readerVouches(c) ? "confirmed" : "unconfirmed";
  }
  return "unchecked";
}

/**
 * The corrected reading consensus uses in place of the claim's own, when there is one: an applied
 * unit correction on a claim no analyst has ruled on.
 */
export function correctedPoint(c: SpecClaim): { value: number; unit?: string } | undefined {
  const fix = c.autoCorrection;
  if (c.review || !fix?.applied || fix.kind !== "unit" || fix.value === undefined) return undefined;
  return { value: fix.value, ...(fix.unit ? { unit: fix.unit } : {}) };
}

/**
 * Set or clear (`review` null) the verdict on one claim. Undefined when the spec or claim is no
 * longer on the entry, so a page holding a stale copy changes nothing.
 *
 * Clearing the verdict of a move takes the copy that was filed under the other attribute back
 * out again - undoing the verdict undoes what the verdict did.
 */
export function reviewClaim(
  drone: Drone,
  specKey: string,
  claim: SpecClaim,
  review: ClaimReview | null,
  at = new Date().toISOString(),
): Drone | undefined {
  const found = locateClaim(drone, specKey, claim);
  if (!found) return undefined;
  const { spec, claim: current } = found;
  const undo =
    !review && current.review?.issue === "attribute" && current.review.movedTo
      ? movedCopy(drone, current.review.movedTo, claimKey(current), current.review.moveId)
      : undefined;
  if (undo?.state === "ambiguous") return undefined;
  if (undo?.state === "absent" && !current.review?.moveId) return undefined;
  if (undo?.state === "found" && !originalMoveReview(undo.claim, current.review!.at))
    return undefined;
  const claims = spec.claims.map((c) => {
    if (c !== current) return c;
    const next = { ...c };
    delete next.review;
    if (review?.correctionDecision) next.correctionRevision = (c.correctionRevision ?? 0) + 1;
    return review ? { ...next, review } : next;
  });
  return {
    ...drone,
    specs: drone.specs.map((s) => {
      if (s === spec) return { ...s, claims };
      if (undo?.state === "found" && s === undo.spec)
        return {
          ...s,
          claims: s.claims.filter((c) => c !== undo.claim),
        };
      return s;
    }),
    updatedAt: review?.at ?? at,
  };
}

/**
 * Add the value an analyst says is right, as a confirmed claim of its own. Parsed when it names
 * a unit ("20 km"), a number when it is one, kept as text otherwise.
 */
export function addAnalystClaim(
  drone: Drone,
  selection: string | SpecAttribute,
  input: string,
  at: string,
): Drone | undefined {
  return addAnalystClaimWithIdentity(drone, selection, input, at)?.drone;
}

export function addAnalystClaimWithIdentity(
  drone: Drone,
  selection: string | SpecAttribute,
  input: string,
  at: string,
): { drone: Drone; claim: SpecClaim } | undefined {
  const raw = input.trim();
  const rows =
    typeof selection === "string"
      ? []
      : drone.specs.filter((s) => specIdentity(s) === specIdentity(selection));
  const spec =
    typeof selection === "string"
      ? uniqueSpec(drone, selection)
      : rows.length === 1
        ? rows[0]
        : undefined;
  if (!raw || !spec) return undefined;
  const normalized = normalizeQuantity(raw, { semantic: attributeSemantic(spec) });
  const numeric = Number(raw);
  const claim: SpecClaim = {
    id: crypto.randomUUID(),
    value: normalized?.canonicalValue ?? (Number.isFinite(numeric) ? numeric : raw),
    ...(normalized
      ? { raw, normalized, normalizationConfidence: normalized.confidence }
      : Number.isFinite(numeric)
        ? {}
        : { raw }),
    source: ANALYST_SOURCE,
    date: at,
    extractionEngine: "analyst",
    review: { verdict: "confirmed", at, by: "analyst" },
  };
  return {
    drone: {
      ...drone,
      specs: drone.specs.map((s) => (s === spec ? { ...s, claims: [...s.claims, claim] } : s)),
      updatedAt: at,
    },
    claim,
  };
}

const attributeMoveId = (sourceKey: string, targetKey: string) =>
  `attribute:${sourceKey}|${targetKey}`;

export const systemMoveId = (sourceKey: string, targetDroneId: string, targetSpecKey: string) =>
  `system:${sourceKey}|${targetDroneId}|${targetSpecKey}`;

function filedClaim(
  claim: SpecClaim,
  sourceKey: string,
  figure: string,
  at: string,
  moveId: string,
  semantic?: string,
): SpecClaim {
  const raw = figure.trim();
  const normalized = raw ? normalizeQuantity(raw, semantic ? { semantic } : undefined) : undefined;
  // Number("") is 0, so an empty reading has to be ruled out before it is tried.
  const numeric = raw ? Number(raw) : Number.NaN;
  return {
    id: crypto.randomUUID(),
    value: normalized?.canonicalValue ?? (Number.isFinite(numeric) ? numeric : claim.value),
    ...(normalized
      ? { raw, normalized, normalizationConfidence: normalized.confidence }
      : { raw: claim.raw ?? String(claim.value) }),
    source: claim.source,
    ...(claim.sourceId ? { sourceId: claim.sourceId } : {}),
    ...(claim.evidence ? { evidence: claim.evidence } : {}),
    date: claim.date ?? at,
    ...(claim.publishedAt ? { publishedAt: claim.publishedAt } : {}),
    movedFrom: sourceKey,
    movedFromMoveId: moveId,
    extractionEngine: "analyst",
    review: { verdict: "confirmed", at, by: "analyst" },
  };
}

export function originalMoveReview(claim: SpecClaim, at: string): boolean {
  return (
    canonicalJsonStringify(claim.review) ===
    canonicalJsonStringify({ verdict: "confirmed", by: "analyst", at })
  );
}

function sameMovedReading(a: SpecClaim, b: SpecClaim): boolean {
  const reading = (c: SpecClaim) =>
    canonicalJsonStringify([
      c.value,
      c.raw,
      c.normalized,
      c.source,
      c.sourceId,
      c.evidence,
      c.review?.verdict,
    ]);
  return reading(a) === reading(b);
}

/**
 * Move a claim to another attribute of the same system.
 *
 * The claim stays on the record where the post put it - the post did say it - but it stops
 * counting there, and the figure is filed under the attribute it actually describes. A speed
 * read as a height is not a wrong figure but a wrong place: ruling it out would throw the
 * figure away, so it is moved instead.
 *
 * The moved claim carries the analyst's own reading ("600 km/h"), because only the analyst
 * knows that the sentence's "kilometres" was an hour and not a height. Without a reading the
 * claim keeps its number and the target attribute's unit applies.
 */
export function moveClaim(
  drone: Drone,
  specKey: string,
  claim: SpecClaim,
  targetKey: string,
  figure: string,
  at: string,
): Drone | undefined {
  const found = locateClaim(drone, specKey, claim);
  if (!found || found.spec.key === targetKey) return undefined;
  const { spec, claim: current } = found;
  const key = claimKey(current);
  const moveId = attributeMoveId(key, targetKey);
  const copy = movedCopy(drone, targetKey, key, moveId);
  if (
    copy.state === "found" &&
    current.review?.moveId === moveId &&
    current.review.verdict === "rejected" &&
    originalMoveReview(copy.claim, current.review.at) &&
    sameMovedReading(
      copy.claim,
      filedClaim(current, key, figure, at, moveId, attributeSemantic(copy.spec)),
    )
  )
    return drone;
  if (copy.state !== "absent") return undefined;
  if (current.review?.movedTo) return undefined;
  const target = copy.target;
  const moved = filedClaim(current, key, figure, at, moveId, attributeSemantic(target));
  const claims = spec.claims.map((c) =>
    c === current
      ? {
          ...c,
          review: {
            verdict: "rejected",
            issue: "attribute",
            movedTo: targetKey,
            moveId,
            at,
            by: "analyst",
          } satisfies ClaimReview,
        }
      : c,
  );
  return {
    ...drone,
    specs: drone.specs.map((s) => {
      if (s === spec) return { ...s, claims };
      if (s === target) return { ...s, claims: [...s.claims, moved] };
      return s;
    }),
    updatedAt: at,
  };
}

/**
 * Mark the source claim as belonging to another system. The claim stays where the post put it,
 * stops counting there, and points at the entry and attribute that now hold the figure.
 */
export function markClaimMovedToSystem(
  source: Drone,
  specKey: string,
  claim: SpecClaim,
  targetDroneId: string,
  targetSpecKey: string,
  at: string,
): Drone | undefined {
  const found = locateClaim(source, specKey, claim);
  if (!found || source.id === targetDroneId) return undefined;
  const { spec, claim: current } = found;
  const key = claimKey(current);
  const moveId = systemMoveId(key, targetDroneId, targetSpecKey);
  if (
    current.review?.issue === "system" &&
    current.review.verdict === "rejected" &&
    current.review.movedToDroneId === targetDroneId &&
    current.review.movedTo === targetSpecKey &&
    current.review.moveId === moveId
  )
    return source;
  if (current.review?.movedTo) return undefined;
  return {
    ...source,
    specs: source.specs.map((s) =>
      s === spec
        ? {
            ...s,
            claims: s.claims.map((c) =>
              c === current
                ? {
                    ...c,
                    review: {
                      verdict: "rejected",
                      issue: "system",
                      movedTo: targetSpecKey,
                      movedToDroneId: targetDroneId,
                      moveId,
                      at,
                      by: "analyst",
                    } satisfies ClaimReview,
                  }
                : c,
            ),
          }
        : s,
    ),
    updatedAt: at,
  };
}

/**
 * File the moved figure under the target system's attribute. Idempotent: a retried write that
 * already landed on the target leaves it unchanged instead of appending a second copy.
 */
export function fileMovedClaim(
  target: Drone,
  targetSpecKey: string,
  claim: SpecClaim,
  sourceDroneId: string,
  sourceKey: string,
  figure: string,
  at: string,
): Drone | undefined {
  if (target.id === sourceDroneId) return undefined;
  const moveId = systemMoveId(sourceKey, target.id, targetSpecKey);
  const copy = movedCopy(target, targetSpecKey, sourceKey, moveId, sourceDroneId);
  if (copy.state === "ambiguous") return undefined;
  const spec = copy.state === "found" ? copy.spec : copy.target;
  const moved = {
    ...filedClaim(claim, sourceKey, figure, at, moveId, attributeSemantic(spec)),
    movedFromDroneId: sourceDroneId,
  };
  if (copy.state === "found") {
    if (
      !sameMovedReading(copy.claim, moved) ||
      !copy.claim.review ||
      !originalMoveReview(copy.claim, copy.claim.review.at)
    )
      return undefined;
    if (copy.claim.movedFromMoveId) return target;
    return {
      ...target,
      specs: target.specs.map((s) =>
        s === copy.spec
          ? {
              ...s,
              claims: s.claims.map((c) =>
                c === copy.claim ? { ...c, movedFromMoveId: moveId } : c,
              ),
            }
          : s,
      ),
      updatedAt: at,
    };
  }
  return {
    ...target,
    specs: target.specs.map((s) => (s === spec ? { ...s, claims: [...s.claims, moved] } : s)),
    updatedAt: at,
  };
}

/** Pure cross-system move, used by tests and any caller holding both entries. */
export function moveClaimToSystem(
  source: Drone,
  target: Drone,
  specKey: string,
  claim: SpecClaim,
  targetSpecKey: string,
  figure: string,
  at: string,
): { source: Drone; target: Drone } | undefined {
  if (source.id === target.id) return undefined;
  const sourceKey = claimKey(claim);
  const movedSource = markClaimMovedToSystem(source, specKey, claim, target.id, targetSpecKey, at);
  const movedTarget = fileMovedClaim(
    target,
    targetSpecKey,
    claim,
    source.id,
    sourceKey,
    figure,
    at,
  );
  return movedSource && movedTarget ? { source: movedSource, target: movedTarget } : undefined;
}

/**
 * Take the filed copy back out when the analyst undoes a cross-system move. The source verdict is
 * cleared separately, because the two entries are written independently and either may be stale.
 */
export function removeMovedClaim(
  target: Drone,
  sourceDroneId: string,
  sourceKey: string,
  targetSpecKey?: string,
  at = new Date().toISOString(),
  moveId?: string,
): Drone | undefined {
  if (!targetSpecKey) return undefined;
  const copy = movedCopy(target, targetSpecKey, sourceKey, moveId, sourceDroneId);
  if (copy.state === "ambiguous") return undefined;
  if (copy.state === "absent") return target;
  return {
    ...target,
    specs: target.specs.map((s) =>
      s === copy.spec ? { ...s, claims: s.claims.filter((c) => c !== copy.claim) } : s,
    ),
    updatedAt: at,
  };
}

/** A verdict given on a post's claim, kept so a re-analysis of the post can restore it. */
export interface HeldReview {
  droneId: string;
  semantic: string;
  value: string;
  /** The outlet the claim came from, so a verdict never crosses to another outlet's figure. */
  source: string;
  /**
   * The claim's content fingerprint, so the verdict goes back to the same claim and not to
   * another one that happens to carry the same number.
   */
  fingerprint: string;
  review: ClaimReview;
}

/** The verdicts on the claims `mine` selects, before they are retracted. */
export function heldReviews(drone: Drone, mine: (c: SpecClaim) => boolean): HeldReview[] {
  return drone.specs.flatMap((s) =>
    s.claims.flatMap((c) =>
      c.review && mine(c)
        ? [
            {
              droneId: drone.id,
              semantic: attributeSemantic(s),
              value: String(c.value),
              source: c.source,
              fingerprint: claimFingerprint(c),
              review: c.review,
            },
          ]
        : [],
    ),
  );
}

/**
 * Put held verdicts back on the claims a re-analysis produced: same entry, same measurement,
 * same value, from the same post. Without this a re-run would bring a rejected figure back as
 * fresh, unreviewed evidence. A ruled claim the re-run did not reproduce is kept by `keepRuled`
 * (reread-keep.ts). Returns the entry unchanged (same object) when nothing matched.
 */
export function restoreReviews(
  drone: Drone,
  held: readonly HeldReview[],
  mine: (c: SpecClaim) => boolean,
): Drone {
  const mineHere = held.filter((h) => h.droneId === drone.id);
  if (!mineHere.length) return drone;
  let changed = false;
  const specs = drone.specs.map((s) => {
    const semantic = attributeSemantic(s);
    const claims = s.claims.map((c) => {
      if (c.review || !mine(c)) return c;
      // The claim itself, by content: a re-analysis re-creates the claim object, so the id moves
      // but the fingerprint does not. Two claims that only share a number do not match.
      const fingerprint = claimFingerprint(c);
      const h =
        mineHere.find((x) => x.fingerprint === fingerprint) ??
        // A claim whose evidence was re-read differently keeps its source and value, so it still
        // matches the verdict - but only that source's.
        mineHere.find(
          (x) => x.semantic === semantic && x.value === String(c.value) && x.source === c.source,
        );
      if (!h) return c;
      changed = true;
      // Re-extraction transfers the verdict by content, not the decision about an exact proposal.
      const { correctionDecision, ...verdict } = h.review;
      return { ...c, review: correctionDecision ? verdict : h.review };
    });
    return { ...s, claims };
  });
  return changed ? { ...drone, specs } : drone;
}
