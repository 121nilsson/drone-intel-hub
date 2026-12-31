import type { DispatchHashLineage } from "@/entities/dispatch/types";
import type { ControlScript } from "@/entities/media/reader-controls";
import type { Money, MoneyRange } from "@/entities/normalization/currency";
import type { QuantityRange } from "@/entities/normalization/numeric";
import type { NormalizedRFLink } from "@/entities/normalization/rf";
import type { NormalizedQuantity } from "@/entities/normalization/units";
import type { VerifierRule } from "./verification-rules";

export type Domain = "Air" | "Land" | "Sea" | "Multi";
export const DOMAINS: Domain[] = ["Air", "Land", "Sea", "Multi"];

/**
 * What produced a claim: the prompt, pipeline, rule set and name that were in force. A claim
 * without lineage means "unknown", not "none"; it is never backfilled, except contentHash, which
 * the verification backfill reads from the claim's own post.
 */
export interface ClaimLineage {
  promptVersion?: string;
  promptHash?: string;
  pipelineVersion?: string;
  rulesVersion?: number;
  /** Ids of generated rules (cue, context filter, unit scale) that shaped this spec. */
  ruleIds?: string[];
  /** The catalogue name or alias string that resolved the passage to this system. */
  matchedName?: string;
  matchedVia?: "name" | "alias" | "rule_alias";
  /** SimHash of the post the claim came from (the dispatch's contentHash), when known. */
  contentHash?: string;
  /**
   * The outlets the post says it takes its content from, as outlet keys (entities/dispatch/
   * attribution.ts), at most three. A claim that relays another outlet is not a second witness
   * for it: independence reads this (entities/drone/verification-sources.ts).
   */
  origins?: string[];
  /**
   * Perceptual hashes of the post's evidence images at analysis time, at most 8. Independence reads
   * them: two posts that carry one photo within a week are one witness (verification-sources.ts).
   */
  photos?: string[];
  /**
   * The post carried instruction-like text aimed at a model (entities/dispatch/injection-scan.ts)
   * and no analyst cleared it. The second reader's vote does not apply to such a claim, and
   * `suspectVoice` lets an independence rule refuse its post as a witness.
   */
  injectionSuspect?: boolean;
  /**
   * Which dispatch hash implementation produced the copied value. Present only when the dispatch
   * carried that metadata. `claim.sourceId` remains the claim-to-dispatch identity; this field adds
   * no competing id.
   */
  dispatchHash?: DispatchHashLineage;
}

/**
 * How a claim's source unit was established. Only a unit evidenced in the value text or in the
 * quote is a source unit; an extractor's unit that nothing in the text confirms is
 * `extractor_unverified` and must not scale the value; `conflict` means the quote and the
 * extractor disagree, and no unit is chosen.
 */
export type SourceUnitBasis =
  "value_text" | "quote" | "extractor_unverified" | "conflict" | "unknown";

export interface SpecClaim {
  /**
   * For a claim from a page our own search found on a site we do not follow: what confirms it all the
   * same (search-only.ts), set and taken off by the hourly verification run. Absent, the figure is
   * unconfirmed whatever the checks and the readers say.
   */
  searchWitness?: { by: "outlet_followed" | "known_outlet"; at: string };
  /**
   * The second reader contradicted this verified claim, quoting the post, so it is unconfirmed
   * (reader-hold.ts). It lies on the claim and not on the reading, which a new reading replaces.
   * `family`: the model family whose reading it rests on, which has to have earned it.
   * `releasedAt`: the owner took the hold back, and this claim is not held again as it stands.
   */
  readerHold?: { at: string; claimFingerprint: string; family: string; releasedAt?: string };
  /** What the figure is said of, as a reader of another model family read it (figure-kind.ts). */
  figureKind?: ClaimFigureKind;
  processingLineage?: import("../dispatch/processing-lineage").ClaimProcessingV1;
  /** Survives clearing the review so an earlier submission cannot recreate it. */
  correctionRevision?: number;
  /** Stable identity assigned at creation. Older claims without one fall back to a composite key. */
  id?: string;
  value: number | string;
  /** How this claim was produced. Absent on claims written before lineage existed. */
  lineage?: ClaimLineage;
  /** Verbatim text when the value was parsed from a string. */
  raw?: string;
  /** Parsed measurement in canonical units. Absent means not parsed. */
  normalized?: NormalizedQuantity;
  /** Deterministic parser confidence, 0..1. */
  normalizationConfidence?: number;
  /**
   * The unit the figure was written in, when the source text shows it. Only a unit evidenced in
   * the value text or the quote counts; the attribute's unit never does (see `SourceUnitBasis`).
   */
  sourceUnit?: string;
  sourceUnitBasis?: SourceUnitBasis;
  source: string;
  /** RawDispatch id when this claim came from ingestion. */
  sourceId?: string;
  evidence?: string;
  /** Verbatim sentence or heading from the source that establishes the system context. */
  contextAnchor?: string;
  extractionConfidence?: number;
  extractionEngine?: string;
  /** null marks a known non-model observation. Absent on legacy claims. */
  producer?: ExtractionProducer | null;
  /** The model that served the last AI pass over the post. */
  model?: string;
  /**
   * Every AI model that read the post, when it was more than one: a figure tier 1 found survives
   * a tier 2 pass on another model, and `model` names only the second. A second reader must be
   * none of these (`extractorModels`). Absent on claims written before it existed.
   */
  models?: string[];
  /**
   * When the report was read, ISO. A re-analysis rewrites it, so it never places a figure in time.
   * Empty on starting data (starting-data.ts): no report was read.
   */
  date: string;
  /** When the post was published, stamped at ingest. What a step change is dated by (figure-drift.ts). */
  publishedAt?: string;
  /**
   * The key of the claim this one was moved from, when an analyst filed it under another
   * attribute. Undoing the move finds the copy through it.
   */
  movedFrom?: string;
  /** Entry the claim was moved from, when it crossed systems rather than attributes. */
  movedFromDroneId?: string;
  /**
   * The cross-system move that filed this copy. Unlike `movedFrom`, it survives a re-analysis
   * that recreates the source claim with a new id, so undo still finds the copy.
   */
  movedFromMoveId?: string;
  /**
   * Set when the deep model was asked which report behind a contested spec this one supports
   * (features/intake/contradictions.ts). An "outlier" verdict never removes or rewrites the
   * claim - the report said what it said - it records what the check concluded, so a reader
   * sees an adjudicated disagreement instead of an unresolved one.
   */
  adjudication?: {
    verdict: "supported" | "outlier";
    confidence: number;
    at: string;
    reason?: string;
    /**
     * For an outlier: the machine evidence that set it aside (contradiction-grounds.ts). A pick
     * without one is never recorded. Absent on verdicts written before grounds were required.
     */
    ground?: "checks" | "reader" | "confirmed" | "sources";
  };
  /**
   * An analyst's verdict on this claim, which outranks the contradiction check. Kept apart from
   * `adjudication` rather than written over it: the two verdicts side by side are what later
   * measures how often the model's check agrees with a person.
   */
  review?: ClaimReview;
  /**
   * What the deterministic corrector found wrong with this claim (auto-correction.ts). Like the
   * other verdicts it never rewrites the claim; consensus reads it only once `applied`.
   */
  autoCorrection?: AutoCorrection;
  /**
   * The machine's own check of this claim against the source and the attribute it was filed
   * under (verification.ts). Additive and separate from every other verdict: it never removes
   * a claim by itself in Phase 1 - it records whether the evidence, units, bounds and identity
   * hold, so the autonomy loops can be measured before any human gate is removed.
   */
  verification?: ClaimVerification;
  /**
   * A second reader's answer: a different model from the one that extracted the claim was asked
   * whether the post states it (entailment.ts). Kept apart from `verification`: it changes a
   * claim's grade only through `vote` (reader-vote.ts), which the injected controls earn.
   */
  entailment?: ClaimEntailment;
  /**
   * The image reader holds a vote for this claim's script (image-vote.ts): the figure was read
   * from an image of the post, and the model that read it has earned, on drawn controls, the
   * word of a reader. Only that vote can confirm a claim whose evidence is image text.
   */
  imageVote?: { script: ControlScript; provider: string; model: string; at: string };
  /**
   * Set when an analyst put back the outlet and date the catalogue repair had taken off a starting
   * figure (starting-data.ts): the repair leaves it from then on.
   */
  kept?: { by: "analyst"; at: string };
  /**
   * A re-read of the post had removed this claim, and the catalogue repair put it back at `at` from
   * the stored reading `candidateId` (reread-restore.ts).
   */
  restored?: { at: string; candidateId: string };
}

/**
 * property: what the system is or can do. event: what it was on one occasion. plan: what is wanted or
 * promised for later. unclear: the reader could not say, or quoted what the post does not hold.
 */
export type FigureKind = "property" | "event" | "plan" | "unclear";

export interface ClaimFigureKind {
  kind: FigureKind;
  /** The passage that shows the occasion or the plan, found in the post. */
  span?: string;
  provider: string;
  model: string;
  version: string;
  /** The claim and post text it was given on: a changed one is read again. */
  claimFingerprint: string;
  at: string;
  /** Held as unconfirmed on this reading since. */
  heldAt?: string;
  /** The owner took the hold back: not held again as the claim stands. */
  releasedAt?: string;
}

/**
 * supported: the post states it. contradicted: it states a different value, or the value of
 * another system. not_found: it does not say. uncertain: the reader cannot say. New reader runs
 * produce only these four.
 */
export type EntailmentVerdict = "supported" | "contradicted" | "not_found" | "uncertain";

/**
 * What a stored reading may hold. "unsupported" is the legacy verdict that folded contradicted
 * and not_found together; it is kept as written and never re-read as either one.
 */
export type StoredEntailmentVerdict = EntailmentVerdict | "unsupported";

export interface ClaimEntailment {
  verdict: StoredEntailmentVerdict;
  /**
   * Hash of the claim this verdict was given on (identity, value, unit, evidence, post text). A
   * claim whose value changed under an unchanged post is read again. Absent on readings written
   * before it existed: those cannot be shown to describe the claim as it is now.
   */
  claimFingerprint?: string;
  /** Hash of the exact system and user prompt sent to the reader, including the cut post text. */
  readerInputHash?: string;
  /** The post was longer than the reader was shown. */
  truncated?: boolean;
  /**
   * The passage the reader gave as its reason, only when it was found in the post. A passage
   * the post does not contain makes the verdict `uncertain`, whatever the reader said.
   */
  span?: string;
  /**
   * The passage the reader gave for a "supported" that the post does not contain, which is why the
   * verdict reads `uncertain`. No evidence, and nothing counts it: it shows what was misquoted.
   * Absent on readings before 2026-12-22.
   */
  missedSpan?: string;
  /** Why a verdict was downgraded or could not be given, in the verifier's own words. */
  note?: string;
  provider: string;
  model: string;
  /**
   * checked: the claim names the model that extracted it, and the reader is a different one.
   * unknown: the claim names none (written before that was recorded), so the reader may be the
   * extractor. Reported apart, because a model grading its own reading is not a second reader.
   */
  independence: "checked" | "unknown";
  /** The post text this verdict was given on, hashed: a changed post is judged again. */
  textHash: string;
  version: string;
  at: string;
  /**
   * The attribute family and language the reader's controls are counted under for this claim
   * (`claimStratum` in reader-vote.ts), fixed when the verdict was given.
   */
  stratum?: { family: string; language: string };
  /**
   * The reader holds a vote on this claim: it is independent of the extractor and its injected
   * controls in this stratum keep false supports within the low budget. Re-stamped every run
   * (`stampReaderVotes`), so a stratum that drifts over budget takes its votes back. Only a
   * "supported" verdict uses it (`readerVouches` in claim-review.ts).
   */
  vote?: boolean;
  /**
   * The reader holds an objection on this claim: it is independent of the extractor, its true
   * controls in this stratum keep false objections within the low budget, and a "contradicted"
   * with a passage found in the post is the reading. Re-stamped every run like `vote`; only a
   * "contradicted" uses it (`readerObjects` in claim-review.ts).
   */
  objection?: boolean;
  /**
   * Who gave the objection its weight: the reader's own true controls ("reader"), or a challenger
   * that read the same post blind and contradicted the claim too, with its own controls earned
   * ("challenger", entities/drone/challenger.ts). Absent with no objection.
   */
  objectionBy?: "reader" | "challenger";
  /**
   * A third reading, asked only when the reader contradicted an uncertain claim and holds no
   * objection of its own: a model of another family than the reader and every extractor, shown
   * the same question blind (never the reader's answer). It decides nothing on its own.
   */
  challenge?: ClaimChallenge;
}

export interface ClaimChallenge {
  verdict: EntailmentVerdict;
  /** The passage the challenger gave, only when it is in the post. */
  span?: string;
  provider: string;
  model: string;
  at: string;
  /** The reading it challenged: a later reading of a changed claim leaves this challenge stale. */
  claimFingerprint?: string;
}

export type VerificationVerdict = "pass" | "fail" | "uncertain";

/** What the verification checks, as a whole, conclude about a claim. */
export type VerificationState = "verified" | "uncertain" | "rejected";

export type VerificationKind =
  | "evidence_span"
  | "unit_dimension"
  | "bounds"
  | "identity"
  | "target"
  | "value_in_quote"
  | "attribute_words"
  | "ai_entailment"
  | "cross_source"
  | "reference"
  | "image_text";

export interface VerificationCheck {
  /** Stable per kind, so a recomputation can be compared without looking at the timestamp. */
  id: string;
  kind: VerificationKind;
  /**
   * The code branch that produced this check (verification-rules.ts). Absent on a verdict written
   * before `deterministic-28`, and on one whose post has left the archive since: those keep their
   * older verdict and are never re-verified.
   */
  rule?: VerifierRule;
  verdict: VerificationVerdict;
  /**
   * Set by the hourly verification run on the identity check of a claim whose pass path is held
   * (`verifier_path_held`, verification-held.ts). The check keeps its verdict, confidence, detail
   * and rule, so that taking the marker off restores the verdict exactly and without the post;
   * `conclude()` counts a held pass as uncertain. Only ever set on a pass.
   */
  held?: true;
  /**
   * False when the check has nothing to say about this claim (a text value has no unit, a
   * seed claim has no source post). An inapplicable check is reported but never lowers coverage.
   */
  applicable: boolean;
  /**
   * How sure the check is of its own verdict, 0..1. Hand-set per branch (identity passes at 0.8
   * direct, 0.75 anchor, 0.6 antecedent, 0.5 post) and read only by `conclude()` and
   * `sameVerification()`; everything that steers reads `state`. It is deliberately not calibrated
   * per pass path: 60 right cases a path would give 30 a half, and 0 errors in 30 is a bound of
   * 9.5 %, so no path could be shown within a 5 % budget, and every path without an error would
   * get the same 0.905, a number about how many cases were built. The share right among a path's
   * passes also follows the mix of right and wrong cases someone chose to build. What steers is
   * whether a path may pass at all (`verification:paths`), not a number on the check.
   */
  confidence?: number;
  /** Check `image_text` only: the vision reader (provider/model) whose transcription carries the quote. */
  reader?: string;
  detail?: string;
  evidence?: string;
  sourceId?: string;
  model?: string;
  verifierVersion: string;
  at: string;
}

export interface ClaimVerification {
  state: VerificationState;
  checks: VerificationCheck[];
  /** Confidence of the weakest passing check; 0 when any applicable check failed. */
  confidence: number;
  /** Share of applicable checks that reached a definite pass or fail. */
  coverage: number;
  /**
   * The rule of the check that decided the state: the first failed one, else the first uncertain
   * one, else (verified) the identity check's. Absent when that check carries no rule.
   */
  decidedBy?: VerifierRule;
  /** Distinct outlets whose claims on the same attribute state the same figure. */
  independentSources: number;
  verifierVersion: string;
  at: string;
}

export interface AutoCorrection {
  /** "unit": the figure was read in the wrong unit; "implausible": no reading of it is possible. */
  kind: "unit" | "implausible";
  /** "consensus": the other sources agree on another figure; "bounds": physically out of range. */
  basis: "consensus" | "bounds";
  /** The corrected point value, in `unit` (kind "unit" only). */
  value?: number;
  unit?: string;
  /** What the reading was multiplied by to reach `value`. */
  factor?: number;
  /**
   * Whether consensus uses the correction. Set by the corrector from the trust analysts have given
   * this kind of correction; until then it is a proposal shown beside the claim.
   */
  applied: boolean;
  at: string;
}

export type CorrectionDecisionKind =
  "confirm_original" | "reject_without_replacement" | "accept_proposal" | "enter_replacement";

export interface CorrectionReplacement {
  id: string;
  value?: number;
  unit?: string;
  range?: QuantityRange;
}

/** Current explicit response to the finding shown on this occurrence. Its timestamp is review.at. */
export interface CorrectionDecision {
  version: 1;
  outcome: CorrectionDecisionKind;
  original: { droneId: string; claimId: string; placement: string };
  proposal: AutoCorrection;
  replacement?: CorrectionReplacement;
  /** Analyst assertion, present only when explicitly selected for a replacement. */
  sourceChecked?: true;
}

/** What an analyst found wrong with a claim. */
export type ClaimIssue =
  /** The report gives the figure, but the figure is wrong. */
  | "value"
  /** The figure was read in the wrong unit or misparsed. */
  | "unit"
  /** The report is about another system. */
  | "system"
  /** The figure is right, but it describes another attribute of this system. */
  | "attribute";

export type AliasKind =
  | "designation"
  | "reporting_name"
  | "transliteration"
  | "slang"
  /** Migrated from the pre-claim flat list; treated as verified by the analyst sweep. */
  | "legacy";

export interface AliasReview {
  verdict: "confirmed" | "rejected";
  at: string;
  by: "analyst";
  /** On the source entry: the entry the alias was filed under instead. */
  movedToDroneId?: string;
  /** On the filed copy: the entry the alias came from. */
  movedFromDroneId?: string;
  /**
   * Identity of the cross-system move, shared by both review marks, so a re-ingested claim and
   * its undo still find each other across two independently written entries.
   */
  moveId?: string;
}

/** One report's reading of a system's country of origin. */
export interface OriginClaim {
  /** ISO 3166-1 alpha-2, as countryCode() normalizes it ("EU" for a joint European programme). */
  country: string;
  /** "Outlet · URL", same convention as SpecClaim.source. */
  source: string;
  sourceId?: string;
  /** The candidate it came from: one claim per candidate, so re-reading a post adds nothing. */
  candidateId?: string;
  at: string;
}

/**
 * Set when the system filled an unknown origin from the reports: what was there, what it became,
 * and what it rested on. The record is the way back: restoring `previous` undoes the fill.
 */
export interface OriginAuto {
  at: string;
  /** The origin before the fill (an unknown marker, usually "??"). */
  previous: string;
  origin: string;
  /**
   * How many gave this country, none giving another unless `against` says so: independent sources when `counted` says so,
   * reports (two from one outlet were two) on a fill made before the count changed.
   */
  reports: number;
  /** Set on a fill counted by independent sources (origin-audit.ts `originTally`). */
  counted?: "sources";
  /** Independent sources that gave another country, when a clear majority overruled them. */
  against?: number;
  /** The outlets of those reports. */
  sources: string[];
  /**
   * Set when no report gave the country and it was read from the system's manufacturer instead
   * (organisation-country.ts): the maker and the other systems it rested on. `reports` is 0.
   */
  basis?: { manufacturer: string; systems: Array<{ id: string; name: string }>; of: number };
  /** Set when the system took the fill back (invariants.server.ts): `previous` is restored. */
  revokedAt?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
  revokedReason?: string;
}

/**
 * The analyst's decision on an origin. `turnedDown` are the countries the reports proposed that
 * the analyst ruled out; they are not proposed again, however many more reports say so.
 */
export interface OriginReview {
  origin: string;
  turnedDown: string[];
  at: string;
  by: "analyst";
}

/** One reading of a possible-duplicate pair by the two readers of the duplicate jury. */
export interface DuplicateJuryRead {
  /** The sorted pair of entry ids, `a|b`. */
  pair: string;
  at: string;
  /** The reports shown, as a hash of their ids: a different set means the pair has new evidence. */
  signature: string;
  /** Each reader's answer, `same`, `variant`, `different` or `unclear`, `(no quote)` when unquoted. */
  answers: Record<string, string>;
  outcome: "merged" | "marked_distinct" | "variant" | "rested" | "no_reports";
}

/** The marker of an automatic merge (shared/infra/identity/merge-promotion.server.ts). */
export interface MergeAutoDecision {
  at: string;
  /** The entry it was merged into, and the journal action that wrote the redirect. */
  into: string;
  actionId?: string;
  reasons: string[];
  /** What the reasons rested on: quotes and post ids, source counts. */
  evidence: {
    wikidata?: string;
    equivalenceSources: number;
    rivalSources: number;
    quotes: { postId: string; passage: string }[];
    storedAlias?: string;
    /** The donor's verified alias the equivalence was read under, when not its own name. */
    readUnder?: string;
    /** The two entries' own names are the same name in another spelling (merge-gate.ts). */
    sameName?: string;
    /** The readers whose reports-quoting verdict was a reason (merge-gate.ts, `MergeContext.jury`). */
    jury?: { readers: string[]; quotes: { postId: string; passage: string }[] };
  };
  /** The strong-reason count at the time, compared when the pair comes back after a withdrawal. */
  evidenceCount: number;
  cautions: string[];
  checkedAt?: string;
  revokedAt?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
  revokedReason?: string;
}

/** The marker of an automatic split, on the entry split off (entities/drone/split-gate.ts). */
export interface SplitAutoDecision {
  at: string;
  /** The entry it was split off. */
  from: string;
  /** The name form it was split under: the parent's alias, now this entry's name. */
  name: string;
  /** What the parent held for that name, with where, so a withdrawal restores it byte for byte. */
  took: {
    claim?: { index: number; value: AliasClaim };
    aliases: { index: number; value: string }[];
  };
  reasons: string[];
  /** Independent sources that state it a variant of the parent, and that contradict that. */
  sources: number;
  conflictSources: number;
  quotes: { postId: string; passage: string }[];
  /** Posts handed back for re-reading so their figures file under this entry. */
  requeued?: number;
  checkedAt?: string;
  revokedAt?: string;
  revokedReason?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
}

/**
 * The marker of a family class the system set (entities/drone/family-class.ts): what it rested
 * on. A withdrawal clears the class and keeps the marker with `revokedAt`, so the same evidence
 * does not class it again (reapply.ts).
 */
export interface FamilyClassAuto {
  at: string;
  /** The verified variants it is the base of, by id. */
  children: string[];
  /** Specs with figures of its own when it was classed. */
  ownSpecs: number;
  /** Independent sources that use the name generically ("Lancets", "Shahed-type drones"). */
  sources: number;
  quotes: { postId: string; passage: string }[];
  checkedAt?: string;
  revokedAt?: string;
  revokedReason?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
}

/** The marker of an entry the system retired (entities/drone/entry-retirement.ts). */
export interface EntryRetiredAuto {
  at: string;
  /** The name rule that fired, or `readers`: two model readers called it no system. */
  rule: "organisation" | "generic" | "collective" | "readers";
  /** For `readers`: who read it and what they quoted (entry-kind.ts). */
  basis?: KindBasis;
  /** The sentence the ledger and the Catalog page show. */
  reason: string;
  /** The name (and Cyrillic name) it was judged on. */
  name: string;
  checkedAt?: string;
  revokedAt?: string;
  revokedReason?: string;
  /** Set once the ledger has the event for an analyst's restore (the loop writes it). */
  reversalRecorded?: boolean;
  /** Times the system has withdrawn this decision (reapply.ts): the cool-down before it may return. */
  flaps?: number;
  peakEvidence?: number;
}

/**
 * What an entry is in relation to the catalogue's subject. unmanned: an unmanned system of any
 * domain (an interceptor drone included). counter_uas: a system that is not unmanned and that
 * the reports describe as defending against air threats or drones. other: everything else.
 * Unset means the system does not know yet.
 */
export type DroneScope = "unmanned" | "counter_uas" | "other";

/** What two model readers may call an entry (entities/drone/entry-kind.ts): a scope, or no system. */
export type EntryKind = DroneScope | "not_a_system";

/** What a decision of those two readers rests on: each one's sentence from a report it was shown. */
export interface KindBasis {
  /** `provider:model` of each. */
  readers: string[];
  quotes: { reader: string; postId: string; quote: string }[];
}

/** The latest time the two readers looked at an entry: a note, not a decision. */
export interface EntryKindRead {
  at: string;
  /** The reports shown, as a hash of their ids. */
  signature: string;
  answers: Record<string, string>;
  outcome: "scoped" | "retired" | "kept" | "waiting" | "rested" | "unanswered" | "no_reports";
  /** For `kept` and `waiting` (the run had done as many as it may): why an answer both gave was not acted on. */
  why?: string;
}

/**
 * The marker of a scope the system set (entities/drone/scope-class.ts): what it rested on. A
 * withdrawal clears the scope and keeps the marker with `revokedAt`, so the same evidence does not
 * set it again (reapply.ts). A scope files nothing, so the withdrawal is the whole reversal.
 */
export interface ScopeAuto {
  at: string;
  scope: DroneScope;
  /** Independent sources behind the scope it set; 0 when two readers set it (`basis`). */
  sources: number;
  /** Set when two model readers gave the scope, not the count of sources (entry-kind.ts). */
  basis?: KindBasis;
  /** Set once the ledger has the event for an analyst's other scope (the loop writes it). */
  reversalRecorded?: boolean;
  /** Independent sources behind each scope when it was set. */
  counts: Record<DroneScope, number>;
  quotes: { postId: string; passage: string }[];
  checkedAt?: string;
  revokedAt?: string;
  revokedReason?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
}

export interface MergeReview {
  verdict: "rejected";
  at: string;
  by: "analyst";
  /** The entry it was merged into. */
  with: string;
}

export interface MergeUndone {
  at: string;
  by: "analyst" | "auto";
  /** The entry it had been merged into, and when. */
  from: string;
  mergedAt?: string;
  mergedBy?: "analyst" | "auto";
  /** The ledger event for an analyst's undo of an automatic merge is still to be written. */
  unrecorded?: boolean;
}

/** What a system review of one entry found, kept so the next review and the relation loop can read it. */
export interface IdentityReview {
  at: string;
  /** The claims the entry held when it was read, so a later read waits for it to gain some. */
  claims: number;
  /** Reports read. */
  posts: number;
  /** Alias proposals that survived the quote check. */
  aliases: number;
  /** Relation proposals that survived it, each with the quote that states it. */
  relations: {
    kind: "variant_of" | "family_of" | "same_as";
    other: string;
    otherId?: string;
    quote: string;
    postId: string;
  }[];
}

export interface AliasClaim {
  /**
   * Stable identity: `alias-${fold}`, the phonetic key of the declension-stripped alias. One
   * claim per folded shape, so a verbatim verdict survives re-ingestion of any inflected or
   * transliterated form of the same name.
   */
  id: string;
  alias: string;
  status: "verified" | "candidate" | "rejected";
  kind?: AliasKind;
  /** Provenance of the suggestion, same convention as SpecClaim.source ("Outlet · URL"). */
  source?: string;
  sourceId?: string;
  /** The dispatch candidate this suggestion came from, so a panel can open the source post. */
  sourceCandidateId?: string;
  evidence?: string;
  firstSeen: string;
  /** Other catalog entries this alias collides with (it is their canonical identity). */
  conflictWithDroneIds?: string[];
  review?: AliasReview;
  /**
   * Set when the system, not an analyst, made the alias verified because the archive ties it to
   * this entry (alias-support.ts). It is not a review: an analyst's verdict outranks it, and
   * `revokedAt` records that the system took it back. The numbers are what it rested on.
   */
  auto?: AliasAutoDecision;
  /** When the system last looked for support for this candidate and found too little. */
  autoCheckedAt?: string;
  /** What that look found: the counts the standing (alias-standing.ts) and a return read. */
  autoSupport?: { reports: number; equivalenceSources: number; rivalSources: number };
  /**
   * Set when the system set this candidate aside (alias-standing.ts): it cannot be approved as it
   * stands, or has waited too long. It is not a verdict: `review` stays the analyst's, nothing
   * counts it as a rejection, and the claim stays a candidate (it resolves nothing either way).
   * `returnedAt` says it came back, by a later report, because its reason stopped holding, or by
   * an analyst; the age clock then restarts from it.
   */
  setAside?: {
    at: string;
    standing: "descriptive" | "other_system" | "contested" | "awaiting_second_source";
    reason: string;
    /** Independent sources behind the alias when it was set aside: a later report beats this. */
    equivalenceSources: number;
    returnedAt?: string;
    returnedBy?: "support" | "standing" | "analyst";
  };
  /**
   * Set when the system returned a stored alias to candidate because the name is another entry's
   * own and the reports do not say the two are one system (alias-demotion.ts). Not a verdict:
   * `review` stays the analyst's. `revokedAt` says the demotion was taken back.
   */
  demotedAuto?: AliasDemotion;
  /** When the demotion rule last read the reports for this stored alias and left it in place. */
  nameCheckedAt?: string;
}

/** What a demotion rested on, kept on the claim (alias-demotion.ts). */
export interface AliasDemotion {
  at: string;
  /** The other entry whose own name the alias is, or the one a shared name belongs to. */
  ownerId: string;
  ownerName: string;
  /** Why a name both entries stored is the other's (alias-demotion.ts `sharedNameOwner`). */
  because?: string;
  /** Why the merge gate holds the entry and that other entry apart: its hard blocks. */
  apart: string[];
  /** Posts that carried the alias, and independent sources stating the two names are one system. */
  reports: number;
  equivalenceSources: number;
  /** The posts handed back for reading; taking the demotion back hands the same ones back. */
  posts: string[];
  /** Posts that reached the entry through the name and are still to be handed back. */
  postsLeft?: number;
  revokedAt?: string;
  revokedReason?: string;
}

export interface AliasAutoDecision {
  at: string;
  reports: number;
  equivalenceSources: number;
  rivalSources: number;
  /** Passages that tie the alias to the entry, with the post they are in. */
  quotes: { postId: string; passage: string }[];
  /** The last time the support was found to still hold. */
  checkedAt?: string;
  /** Set when the system withdrew the alias; it may return under the rule in reapply.ts. */
  revokedAt?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
  revokedReason?: string;
}

export interface ClaimReview {
  verdict: "confirmed" | "rejected";
  /** Set when rejected. */
  issue?: ClaimIssue;
  /** The attribute the figure was filed under instead, when the analyst moved it. */
  movedTo?: string;
  /** The entry the figure was filed under instead, when it was moved across systems. */
  movedToDroneId?: string;
  /**
   * Identity of the cross-system move. The source claim's own id changes when a post is
   * re-analysed; this does not, so the filed copy can still be found for undo.
   */
  moveId?: string;
  correctionDecision?: CorrectionDecision;
  at: string;
  by: "analyst";
}

export interface SpecKeyAuto {
  at: string;
  /** The key the rules already map that this one is a variant of. */
  variantOf: string;
  claims: number;
  entries: number;
  /** The words the key adds to the measurement, when it was mapped as a scoped variant. */
  scope?: string;
  /** The model (provider/model) whose reading of the key was mapped, when it was no spelling variant. */
  by?: string;
  /**
   * Set when two different readers both said the key is the measurement itself with nothing
   * narrower, and no entry holds both with different figures: the row then carries no scope and
   * folds into the plain measurement.
   */
  plain?: true;
  checkedAt?: string;
}

/** Schema-less attribute: any key may be discovered by AI or analysts. */
export interface SpecAttribute {
  key: string;
  label: string;
  unit?: string;
  /** Canonical measurement, e.g. "range.max". Unmapped keys keep their original key. */
  semantic?: string;
  /**
   * Set when the system, not a rule or an analyst, mapped this key onto `semantic`, with what it
   * rested on. `semantic` and this marker go together; removing both restores the key.
   */
  semanticAuto?: SpecKeyAuto;
  /**
   * What the key narrows the measurement to ("low altitude" for `engagement_range_low_altitude`).
   * Written with `semanticAuto` and removed with it. Rows of one measurement with different
   * scopes are different figures and never fold into one value.
   */
  scope?: string;
  /**
   * An analyst took the system's mapping of this key back. The key stays on its own and no loop
   * maps it again; the system's own trust counts the veto against it.
   */
  keyVeto?: { at: string; semantic: string };
  canonicalUnit?: string;
  claims: SpecClaim[];
  discoveredBy: "seed" | "ai" | "analyst";
  /**
   * When the deep model last checked this spec's disagreement. Keeps the check one-shot: a
   * claim dated after it re-opens the question, otherwise the spec is not asked again.
   */
  contradictionCheckedAt?: string;
  /**
   * Set when the model picked a report but a report it would set aside had no ground of its own
   * (contradiction-grounds.ts): the machine evidence the grounds read, as it stood then. When it
   * changes (a claim is verified or rejected, the reader earns an objection) the dispute is asked
   * again, though no new report arrived.
   */
  contradictionGroundsKey?: string;
}

export type RFRole =
  "uplink" | "downlink" | "video" | "gnss" | "antijam" | "telemetry" | "tether" | "unknown";
export interface RFLink {
  role: RFRole;
  /** Raw band label as written. Evidence only; bands are recomputed from freqMHz. */
  band: string;
  freqMHz?: [number, number];
  ieeeBands?: string[];
  natoBands?: string[];
  protocols?: string[];
  isFiberOptic?: boolean;
  confidence?: number;
  tacticalTag?: string;
  notes?: string;
}

export interface SupplyComponent {
  part: string;
  manufacturer: string;
  origin: string; // country code
  category?: string;
  model?: string;
  evidence?: string;
  confidence?: number;
  sourceId?: string;
  /** Set when an analyst put back a part the catalogue repair had dropped (`isEngineMisread`). */
  kept?: { by: "analyst"; at: string };
  /** The same part as other posts state it (observation-sources.ts). */
  also?: SupplyComponent[];
}

export interface PayloadObservation {
  name: string;
  category?: string;
  quantity?: number;
  weightKg?: number;
  evidence?: string;
  confidence?: number;
  sourceId?: string;
  /**
   * Set when an analyst put back an observation the catalogue repair had dropped as a count of
   * weapons (`isWeaponCount`): the repair leaves it from then on.
   */
  kept?: { by: "analyst"; at: string };
  /** The same payload as other posts state it (observation-sources.ts). */
  also?: PayloadObservation[];
}

export interface SensorObservation {
  name: string;
  category: "camera" | "eo" | "ir" | "thermal" | "radar" | "lidar" | "other";
  model?: string;
  manufacturer?: string;
  quantity?: number;
  evidence?: string;
  confidence?: number;
  sourceId?: string;
  /** The same sensor as other posts state it (observation-sources.ts). */
  also?: SensorObservation[];
}

export type EvolutionKind = "frequency" | "motor" | "payload" | "airframe" | "mention" | "other";
export interface EvolutionEvent {
  /** Donor of a catalog merge, used to resume reference updates after a partial save. */
  mergedFromId?: string;
  /** ISO; empty on a note of the starting data, which no report dates (starting-data.ts). */
  date: string;
  kind: EvolutionKind;
  description: string;
  source: string;
  /** As on `SpecClaim.kept`, for a starting note. */
  kept?: { by: "analyst"; at: string };
  /** The queued reading merged here and the facts it added (intake-record.ts), for its undo. */
  intake?: { candidateId: string; added: string[] };
}

/** Wikipedia/Wikidata identity attached by the reference import. Not a spec claim. */
export type OrganizationRole =
  | "manufacturer"
  | "developer"
  | "supplier"
  | "operator"
  | "exporter"
  | "sanctions subject"
  | "other";

export interface OrganizationLink {
  /** Canonical key used to join mentions that do not share a full legal name. */
  organizationId: string;
  name: string;
  role: OrganizationRole;
  country?: string;
  /** Preserves how we learned this association. */
  source?: string;
  /**
   * The model's reason, as links were stored until 2026-12-29. Never a quote and no longer written:
   * of 99 sampled the day before, one stood in any post. What posts say is in `citations`.
   */
  evidence?: string;
  confidence?: number;
  firstSeen?: string;
  lastSeen?: string;
  /** The posts behind the link, one citation each (link-citations.ts). */
  citations?: LinkCitation[];
  /** What the search for a quote in the stored posts has done here (maker-quote-marks.ts). */
  quotesAuto?: MakerQuotesAuto;
}

/** The archive read for who makes a system: on a link stored before readings gave a quote. */
export interface MakerQuotesAuto {
  /** When the posts were last read for it. Absent when they are to be read again at once. */
  checkedAt?: string;
  revokedAt?: string;
  revokedReason?: string;
}

/** What one post says behind a link between two systems, or a system and an organisation. */
export interface LinkCitation {
  /** The post's id. */
  sourceId: string;
  /** "Outlet · URL" of the post. */
  source?: string;
  /** The post's own words, found in the post when stored. */
  quote?: string;
  /** Why the reader says so, when it gave no quote that stands in the post. Never the post's words. */
  reasoning?: string;
  /** The quote was found in the stored post by a rule, and no reading gave it. */
  auto?: true;
  at: string;
}

/** A post's word for a relation of the entry it is stored on. */
export interface RelationCitation extends LinkCitation {
  targetSystemId: string;
  kind: RelationKind;
}

export function organizationKey(name: string): string {
  return (
    name
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u0430-\u044f]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "unknown"
  );
}

export interface DroneReference {
  wikidataId: string;
  alsoIds: string[];
  lang: "en" | "ru" | "uk";
  title: string;
  revisionId: number;
  url: string;
  license: "CC BY-SA 4.0";
  importedAt: string;
}

/**
 * One Wikidata item, already resolved to catalog fields. The server returns these;
 * `applyReference` decides whether each one fills an existing drone or becomes a new card.
 */
export interface ReferenceCard {
  wikidataId: string;
  name: string;
  cyrillic?: string;
  aliases: string[];
  domain: Domain;
  origin: string;
  manufacturer?: string;
  operators: string[];
  summary: string;
  lang: "en" | "ru" | "uk";
  title: string;
  revisionId: number;
  url: string;
  /**
   * Figures from the article's infobox or specification section, plus Wikidata quantities the
   * article lacks. Each carries the template line it was read from as evidence.
   */
  specs?: ExtractedSpec[];
}

/** What a page calls a system. Code here that words a sentence for one is given it (system-label.ts). */
export type NameOf = (d: Pick<Drone, "id" | "name">) => string;

export interface Drone {
  id: string;
  name: string;
  cyrillic?: string;
  /** Flat verified aliases: the derived view every consumer reads, see `claimsToAliases`. */
  aliases: string[];
  /**
   * Alias lifecycle behind the view above: a model suggestion arrives as a candidate and the
   * flat list stays verified-only until an analyst approves it. Absent on entries written
   * before the claim system; those behave exactly as the flat list always did.
   */
  aliasClaims?: AliasClaim[];
  /** The last time a model read this system through its reports (system-review.ts). */
  identityReview?: IdentityReview;
  /** When the models last gave no usable answer about this entry; a review after it outweighs it. */
  identityReviewFailedAt?: string | undefined;
  domain: Domain;
  origin: string; // country of origin code
  /**
   * The country each report gave as this system's origin (entities/drone/origin-audit.ts). The
   * stored origin is set once, at promotion; these are what later reports say, so a wrong first
   * reading can be noticed and proposed for correction instead of standing forever.
   */
  originClaims?: OriginClaim[];
  /** The analyst's last decision on the origin; it outranks every report (origin-audit.ts). */
  originReview?: OriginReview;
  /** Present when the system, not an analyst, filled the origin (see `OriginAuto`). */
  originAuto?: OriginAuto;
  manufacturer?: string; // company that designed/produces the system
  organizationLinks?: OrganizationLink[]; // roles, evidence, and first/last-seen provenance
  /**
   * Maker links whose found quote the owner took back, as `makerLinkKey` names them: never read for
   * again. On the entry, since a link can go and come back with the reports that name it.
   */
  makerQuotesRefused?: string[];
  operators: string[]; // battlefield operator codes
  /** Operators an analyst put back after the repair took them out: it leaves them (operator-audit.ts). */
  operatorsKept?: Array<{ code: string; by: "analyst"; at: string }>;
  /** Raw propulsion text. Never replaced by the canonical id. */
  propulsion: string;
  propulsionId?: string;
  /** Raw installation / airframe text. Never replaced by the canonical id. */
  installation?: string;
  installationId?: string;
  summary: string;
  /** Cached English translation of a non-English source-language summary. */
  summaryEnglish?: string;
  /** AI-generated dossier brief. Long-lived and cached; refreshed on manual request or staleness. */
  /** Structured AI dossier brief parsed from the model output. */
  llmBrief?: {
    overview: string;
    verified: string[];
    caveats: string[];
    provenance: string[];
    nextChecks: string[];
  };
  llmSummary?: string; /** When the current AI brief was generated. */
  llmSummaryGeneratedAt?: string;
  /** Fingerprint of system facts used for the cached AI brief, so merges/edits invalidate it. */
  llmSummaryFingerprint?: string;
  specs: SpecAttribute[];
  /**
   * What reports say happened with the system - launched, intercepted, delivered, produced - over
   * a period (activity.ts). Kept apart from `specs`: "launched 2,800 in August" is not a property
   * of the system, and filed as a spec it became an attribute per month and a meaningless
   * consensus. Nothing reads it into consensus; it is a series, not a figure.
   */
  activity?: ActivityRecord[];
  /**
   * What reports say happened to the system, and where and when: seen, used, shot down, captured,
   * unveiled (reported-events.ts). One event, several sources: the same event from two outlets is
   * one entry with two sources.
   */
  reportedEvents?: ReportedEvent[];
  /**
   * Dates an analyst took back, by the report and event they were read for (`dateReadingKey`), with
   * the date the event keeps instead, if any. Kept on the entry, not on the event: a re-read of the
   * post takes its events out and files them anew.
   */
  undatedReports?: Array<{ key: string; date?: string; by: "analyst"; at: string }>;
  rf: RFLink[];
  components: SupplyComponent[];
  payloads?: PayloadObservation[];
  sensors?: SensorObservation[];
  evolution: EvolutionEvent[];
  counterpartIds: string[];
  /**
   * Explicit family relationship. Variants are not counterparts. Legacy: the typed `relations`
   * below supersede these. Every reader goes through system-hierarchy.ts, which reads both until
   * the repair has copied them all into `relations`; the pipeline still writes these, and every
   * relation write keeps them in step. To retire once the pipeline writes typed relations.
   */
  variantOfId?: string;
  variantIds?: string[];
  /**
   * What kind of system this entry is. `family` is an umbrella (Geran, Shahed): not a build
   * standard, the entry a report naming the family generically ("Gerans", "Shahed-type drones")
   * belongs to, and the one its variants point at.
   */
  systemClass?: SystemClass;
  /**
   * How the system flies, when that changes what a plausible figure is. It swaps the verifier's
   * bounds for a ballistic missile's, so it is never inferred from wording near a name: an analyst sets it, or the system
   * does when independent sources call the entry a ballistic missile (flight-profile-class.ts).
   */
  flightProfile?: FlightProfile;
  /** Set when the system set `flightProfile` (entities/drone/flight-profile-class.ts). */
  flightProfileAuto?: FlightProfileAuto;
  /** An analyst set or cleared the flight profile: the loop never touches it again. */
  flightProfileReview?: { profile: FlightProfile | null; at: string; by: "analyst" };
  /** When the flight-profile loop last read the reports for this entry and set nothing. */
  flightProfileCheckedAt?: string;
  /** Typed, directed relations to other entries, each stated once (system-hierarchy.ts). */
  relations?: SystemRelationClaim[];
  /**
   * The posts behind this entry's relations, by target and kind, whether the link is typed or
   * legacy. Read through `relationCitationsOf` (link-citations.ts).
   */
  relationCitations?: RelationCitation[];
  /**
   * Entries the analyst has said are a different system, though they share names: the family
   * audit does not propose merging them again.
   */
  distinctFrom?: string[];
  /**
   * Pairs the system itself found to be two systems (the identity jury, entities/drone/
   * identity-jury.ts): the same weight as `distinctFrom` for the merge gate and the duplicate
   * suggestions, kept apart from it so the analyst's own marks stay the analyst's, which outrank
   * these. `with` is the other entry's id, `readers` the models that read the reports.
   */
  distinctAuto?: {
    with: string;
    at: string;
    by: string;
    readers?: string[];
    quotes?: { postId: string; passage: string }[];
  }[];
  /**
   * What the duplicate jury last read for each pair this entry is the keeper of
   * (shared/infra/identity/duplicate-jury.server.ts): when, what each reader said, and a
   * signature of the reports shown, so a pair is read again only after 30 days or new reports.
   * The newest few only. Not a change to the entry: `updatedAt` stays.
   */
  duplicateReads?: DuplicateJuryRead[];
  /** When two model readers last said what the entry is (entry-kind.ts). */
  kindRead?: EntryKindRead;
  reference?: DroneReference;
  /**
   * This entry is retired into another: it holds its own claims, aliases and relations as before
   * and readers see them under `mergedInto`'s entry (identity-group.ts). Clearing it undoes the
   * merge; nothing was moved or deleted.
   */
  mergedInto?: string;
  mergedAt?: string;
  mergedBy?: "analyst" | "auto";
  mergeReason?: string;
  /** What an automatic merge of this entry rested on; kept after the merge is withdrawn. */
  mergeAuto?: MergeAutoDecision;
  /** The analyst's verdict on an automatic merge of this entry: the pair is never merged again. */
  mergeReview?: MergeReview;
  /**
   * Set when this entry was un-merged and the posts filed under the keeper since the merge, whose
   * quotes name only this entry, have not yet been handed back for re-reading. The identity loop
   * settles it (ledger event for an analyst's undo, re-filing) and removes it.
   */
  mergeUndone?: MergeUndone;
  /**
   * When the merge loop last read the reports for a pair this entry is the lower id of and the
   * gate refused it, so the loop does not read the same pair every hour (merge-promotion.server.ts).
   * The newest few only; the key is the sorted pair of entry ids.
   */
  mergeChecks?: { pair: string; at: string }[];
  /**
   * Set on an entry the system split off another (shared/infra/identity/split-promotion.server.ts):
   * what it rested on, and the alias it took from the parent so a withdrawal puts it back. Kept
   * after a withdrawal, which redirects this entry into the parent instead of deleting it.
   */
  splitAuto?: SplitAutoDecision;
  /** The analyst's undo of an automatic split (merging it back): that name is never split again. */
  splitReview?: { verdict: "rejected"; at: string; by: "analyst" };
  /** Set when the system classed this entry a family (entities/drone/family-class.ts). */
  classAuto?: FamilyClassAuto;
  /**
   * The analyst's word on the entry's class, set whenever an analyst sets or clears it: the family
   * loop never touches an entry that has one.
   */
  classReview?: { systemClass: SystemClass | null; at: string; by: "analyst" };
  /**
   * Set when the system retired this entry because its name is not a system's name by today's
   * rules (entities/drone/entry-retirement.ts). While in force, readers do not see the entry
   * (`catalogueView`); nothing was moved or deleted, and clearing it brings everything back.
   */
  retiredAuto?: EntryRetiredAuto;
  /** An analyst restored the entry: the retirement loop never retires it again. */
  retireReview?: { verdict: "restored"; at: string; by: "analyst" };
  /** What the entry is in relation to the catalogue's subject (see `DroneScope`); unset when not known. */
  scope?: DroneScope;
  /** Set when the system set `scope` (entities/drone/scope-class.ts). */
  scopeAuto?: ScopeAuto;
  /** The analyst's word on the scope, set whenever an analyst sets or clears it: the loop never touches an entry that has one. */
  scopeReview?: { scope: DroneScope | null; at: string; by: "analyst" };
  /** When the scope loop last read the reports for this entry and settled nothing, so it is not read again at once. */
  scopeCheckedAt?: string;
  /**
   * What that look found: independent sources per scope, and the outlets (as outlet keys) of the
   * posts it quoted. The gap collection reads it to look for a second source where there is one
   * (collection-gaps.ts); it is no decision and no gate reads it.
   */
  scopeSeen?: {
    at: string;
    sources: Record<DroneScope, number>;
    inScope: number;
    outlets: string[];
  };
  /**
   * Set only on an entry a reader built from a merge group (`catalogueView`); never stored. Every
   * write path refuses an entry that carries it, so a union cannot be saved over one document.
   */
  viewOf?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExtractionProducer {
  provider: string;
  model: string;
  tier: "tier1" | "tier2";
}

export interface ExtractedSpec {
  producer?: ExtractionProducer;
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  semantic?: string;
  raw?: string;
  normalized?: NormalizedQuantity;
  /**
   * The unit the figure was written in, when the source text shows it. Only a unit evidenced in
   * the value text or the quote counts as a source unit; `unit` above is the extractor's claim.
   */
  sourceUnit?: string;
  sourceUnitBasis?: SourceUnitBasis;
  money?: Money;
  moneyRange?: MoneyRange;
  /** Canonical measurement unit set by normalization (e.g. "USD" for cost.unit). */
  canonicalUnit?: string;
  /** Verbatim clause supporting this observation. */
  evidence?: string;
  /** Verbatim sentence or heading from the source that establishes the system context. */
  contextAnchor?: string;
  /**
   * Who stands behind the claim after an AI pass judged the heuristic's observations: "both"
   * (the AI restated it), "heuristic" (the AI was shown it and dropped it), "ai" (AI only).
   * Absent on heuristic-only extractions and on candidates stored before provenance existed.
   */
  provenance?: SpecProvenance;
  /** Generated rules (cue, context filter, unit scale) that shaped this observation. */
  ruleIds?: string[];
}

export type SpecProvenance = "heuristic" | "ai" | "both";

export interface DetectedSystem {
  name: string;
  matchId?: string;
  variantOf?: string;
  /** Verbatim passage that states `variantOf`. */
  variantOfEvidence?: string;
  /** How the passage was tied to this system: its name, one of its aliases, or a rule-added alias. */
  matchedVia?: "name" | "alias" | "rule_alias";
}

export interface SystemExtraction extends DetectedSystem {
  /** Made, at least in part, from the reading's top level, which does not say whose figures are. */
  topLevel?: boolean;
  aliases?: string[];
  domain?: Domain;
  origin?: string;
  manufacturer?: string;
  /** Verbatim passage that states `manufacturer`. */
  manufacturerEvidence?: string;
  organizationLinks?: OrganizationLink[];
  operators?: string[];
  propulsion?: string;
  installation?: string;
  guidance?: string[];
  specs: ExtractedSpec[];
  rfBands: string[];
  components?: SupplyComponent[];
  payloads?: PayloadObservation[];
  sensors?: SensorObservation[];
  events?: ExtractedEvent[];
  confidence: number;
  rationale?: string;
}

export interface ExtractionMetadata {
  schemaVersion: number;
  engine: "heuristic" | "ai" | "combined";
  model?: string;
  /** Every AI model whose answer went into this extraction, in the order they answered. */
  models?: string[];
  promptVersion?: string;
  promptHash?: string;
  escalationReasons?: string[];
  analyzedAt: string;
  /**
   * The post's language and its arm for each extraction hint on trial or applied, stamped by the
   * server's extractor whichever arm it is (extraction-hints.ts). The hint loop compares the arms.
   */
  hints?: import("./extraction-hints").HintStamp;
  /** What the model's replies listed and how much of it had no readable form (reply-items.ts). */
  replyItems?: import("./reply-items").ReplyItems;
  /** A model gave every operator at the top; without it a combined reading may hold a guess. */
  operatorsByModel?: true;
}

export interface Extraction {
  name?: string;
  aliases: string[];
  domain?: Domain;
  origin?: string;
  manufacturer?: string;
  /** Verbatim passage that states `manufacturer`. */
  manufacturerEvidence?: string;
  operators: string[];
  propulsion?: string;
  propulsionId?: string;
  installation?: string;
  installationId?: string;
  specs: ExtractedSpec[];
  /** Raw band strings from the extractor. Evidence; normalization reads these. */
  rfBands: string[];
  rf?: NormalizedRFLink[];
  systems?: DetectedSystem[];
  /** Per-system results prevent facts from a multi-system report being cross-attributed. */
  systemExtractions?: SystemExtraction[];
  components?: SupplyComponent[];
  payloads?: PayloadObservation[];
  sensors?: SensorObservation[];
  /** Events of the primary system; the others' sit in `systemExtractions[].events`. */
  events?: ExtractedEvent[];
  guidance?: string[];
  matchId?: string;
  confidence: number; // 0..1
  rationale: string;
  metadata?: ExtractionMetadata;
}

export type CandidateStatus = "pending" | "promoted" | "merged" | "discarded";
export interface CandidateQuality {
  /** Model/system quality score used for triage. */
  confidence: number;
  /** Number of extracted specs retained for this candidate. */
  specCount: number;
  /** Specs whose evidence text was actually retained after the autonomy brake. */
  evidenceSpecCount: number;
  /** Systems the extraction attributed this candidate/text to. */
  systemNames: string[];
  /** Candidate quality risks that keep it in review. */
  risks: string[];
  /** Runtime triage outcome this candidate reached. */
  decision?: "auto-merged" | "auto-promoted" | "queued" | "auto-discarded";
}

export interface Candidate {
  processingLineage?: import("../dispatch/processing-lineage").CandidateProcessingV1;
  id: string;
  raw: string;
  source: string;
  /**
   * The archived post this came from; absent for pasted text. Promote and merge stamp it on the
   * claims they write, so a later verifier run can find the post again.
   */
  dispatchId?: string;
  /** When that post was published: an activity figure's month without a year is placed by it. */
  publishedAt?: string;
  /** Copied from the dispatch at analysis time; never recomputed when the candidate is resolved. */
  contentHash?: string;
  hashProvenance?: DispatchHashLineage;
  /** Outlet keys the post attributes its content to; copied onto each claim's lineage. */
  origins?: string[];
  /** Perceptual hashes of the post's evidence images; copied onto each claim's lineage. */
  photos?: string[];
  /** The post was flagged as instruction-like text; copied onto each claim's lineage. */
  injectionSuspect?: boolean;
  /** What a model read in the post's images, kept apart from `raw` so a later verification marks it. */
  imageText?: string;
  createdAt: string;
  tier: 1 | 2;
  extraction: Extraction;
  status: CandidateStatus;
  resolvedInto?: string;
  supersededBy?: string;
  /** Who resolved it; absent on candidates resolved before auto-triage existed. */
  resolvedBy?: "auto" | "analyst";
  /** When the deep model was asked whether this is its matched catalog entry; asked once. */
  adjudicatedAt?: string;
  /** The version of the question it was asked (auto-triage.ts `ADJUDICATION_VERSION`); absent: the first. */
  adjudicationVersion?: number;
  /**
   * The entry a model said this is not although it has the entry's name. Corroboration files a name
   * under the entry that has it, so without this the refusal is undone when a second outlet uses
   * the word ("Odin", "Viktor").
   */
  refusedEntryId?: string;
  /**
   * Set when a person refused it, by taking the merge back on the Ledger page. Such a refusal is
   * not asked again under a new question, and holds for every later reading of the same post.
   */
  refusedBy?: "analyst";
  /** Explainability snapshot captured at ingest time. */
  quality?: CandidateQuality;
  /**
   * Why the queue discarded it by itself, and when (queue-standing.ts). The reasons that say the
   * name is no system, or the report weak, count towards a learned negative; "uncorroborated",
   * "unsettled" and "unreviewed" say only that nobody backed the report in time, so they do not.
   * Stays on a candidate that was later promoted or merged: the status is what it came to.
   */
  agedOut?: {
    at: string;
    reason: "low_confidence" | "not_a_system" | "uncorroborated" | "unsettled" | "unreviewed";
  };
  /** When a model of another family was asked about the matched entry, after the first was not sure; once. */
  adjudicatedSecondAt?: string;
  /** When the queue handed the post back for analysis because no model had read this candidate; once. */
  reanalysisRequestedAt?: string;
  /**
   * When an analyst returned it to the queue from "Set aside by the system". Every age rule counts
   * from here instead of `createdAt`, so the next run does not set it aside again at once.
   */
  restoredAt?: string;
  /**
   * When the queue matched this new name to the catalogue entry that has it as its own name
   * (queue-standing.ts `nameMatchOf`). Set once: a name the deep model then said is not that entry
   * is released and not matched again.
   */
  nameMatchedAt?: string;
}

/** Plain-text country code; rendered flags live in `CountryBadge` (flag-icons). */
export const flag = (c: string) => c.trim().toUpperCase();

/** What a report counted. */
export type ActivityMetric =
  "launched" | "intercepted" | "delivered" | "produced" | "kills" | "ordered";

/** One activity figure from one report, with the period it covers when the report says. */
export interface ActivityRecord {
  id: string;
  metric: ActivityMetric;
  /** The attribute the extractor filed it under, kept so nothing it said is lost. */
  label: string;
  /** The figure as the report gave it ("more than 2,800"). */
  raw: string;
  /** A point, or a bound when the report gave one ("more than" → min). */
  quantity: { value?: number; min?: number; max?: number; approximate?: boolean };
  /** What was counted, when the report names it ("missiles", "drones", "rounds"). */
  unit?: string;
  /** The period the figure covers, as an ISO date span; `label` is how the report put it. */
  period?: { from?: string; to?: string; label: string };
  /** A rate rather than a total ("per month", "a year"). */
  per?: "day" | "week" | "month" | "year";
  source: string;
  sourceId?: string;
  evidence?: string;
  /** When the report was read. */
  date: string;
  /** When the post was published, which a month without a year was placed against. */
  publishedAt?: string;
  extractionEngine?: string;
  model?: string;
  /** Who stood behind the figure after an AI pass (ExtractedSpec.provenance); absent when repaired. */
  provenance?: SpecProvenance;
}

export const EVENT_KINDS = [
  "sighting",
  "strike",
  "shootdown",
  "capture",
  "test",
  "unveiling",
  "delivery",
  "production",
  "other",
] as const;
export type ReportedEventKind = (typeof EVENT_KINDS)[number];

/** One event as a reader of a post reports it: the words are the report's, nothing is resolved. */
export interface ExtractedEvent {
  kind: ReportedEventKind;
  /** The date as the report states it ("12 March", "yesterday", "in August"). */
  date?: string;
  /** The place as written. */
  place?: string;
  /** ISO2. */
  country?: string;
  /** Short verbatim quote from the post. */
  evidence: string;
  confidence?: number;
}

/** One report of an event. */
export interface ReportedEventSource {
  source: string;
  sourceId?: string;
  evidence: string;
  /** When the report was read. */
  date: string;
  publishedAt?: string;
  /** The report's own wording of the date. */
  wording?: string;
  extractionEngine?: string;
  model?: string;
  confidence?: number;
}

/** An event that happened to a system, from the reports that state it. */
export interface ReportedEvent {
  id: string;
  kind: ReportedEventKind;
  /** ISO day (2025-03-12), month (2025-03) or year (2025), as far as the report allows. */
  date?: string;
  /** The report's wording of the date, kept beside the resolved one. */
  dateLabel?: string;
  place?: string;
  country?: string;
  sources: ReportedEventSource[];
}

/**
 * platform: a complete vehicle (aircraft, UAV, USV, tank). family: an umbrella over variants of
 * one design (Geran, Shahed). complex: a distributed battery of radar, command and launchers
 * (Patriot). subsystem: an integrated unit of one (radar, ground station, engine). effector: an
 * expended munition (missile, glide bomb). payload_ew: a removable pod, jammer or optronic ball.
 */
export type SystemClass =
  "platform" | "family" | "complex" | "subsystem" | "effector" | "payload_ew";

/** A trajectory the general plausibility bounds do not fit (auto-correction.ts). */
export type FlightProfile = "ballistic";

/**
 * The marker of a flight profile the system set (entities/drone/flight-profile-class.ts): what it
 * rested on. A withdrawal clears the profile and keeps the marker with `revokedAt`, so the same
 * evidence does not set it again (reapply.ts).
 */
export interface FlightProfileAuto {
  at: string;
  profile: FlightProfile;
  /** Independent sources that bind a ballistic descriptor to the entry's name. */
  sources: number;
  quotes: { postId: string; passage: string }[];
  checkedAt?: string;
  revokedAt?: string;
  revokedReason?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
}

/**
 * The relations that are stored, each in one direction only, from the entry that depends on the
 * other: a variant points at its family, a clone at its origin, a radar at its battery, a missile
 * at its launcher, a pod at its carrier. `counterpart_to` is symmetric and stored once.
 */
export type RelationKind =
  "variant_of" | "derived_from" | "subsystem_of" | "effector_for" | "carried_by" | "counterpart_to";

/** How a relation reads from the other end. Never stored: generated by the resolver. */
export type RelationDisplayKind =
  RelationKind | "has_variant" | "parent_of" | "has_subsystem" | "operates_effector" | "carries";

export interface SystemRelationClaim {
  id: string;
  targetSystemId: string;
  kind: RelationKind;
  /**
   * verified: stated by an analyst, or carried over from a link the catalogue already held.
   * candidate: suggested by a report, waiting for review; nothing reads it as true until then.
   * rejected: reviewed and turned down, kept so it is not suggested again.
   */
  status: "verified" | "candidate" | "rejected";
  role?: string;
  notes?: string;
  /** "Outlet · URL" of the report that suggested it. */
  source?: string;
  sourceId?: string;
  sourceCandidateId?: string;
  /** The sentence that suggested it. */
  evidence?: string;
  confidence?: number;
  date: string;
  /**
   * Set when confirming this claim wrote the legacy link it mirrors (`variantOfId`), so taking
   * the verdict back removes only a link the verdict made, never one that predates it.
   */
  wroteLegacy?: boolean;
  /** Set when rejecting this claim removed the legacy link, so taking it back restores it. */
  clearedLegacy?: boolean;
  /** The analyst's verdict, which outranks `status` (as on an alias claim). */
  review?: { verdict: "confirmed" | "rejected"; by: "analyst"; at: string; notes?: string };
  /**
   * Set when the system, not an analyst, made this relation verified, with what it rested on.
   * `revokedAt` records that the system took it back.
   */
  auto?: RelationAutoDecision;
  /** When the system last looked for support for this candidate and found too little. */
  autoCheckedAt?: string;
  /**
   * Set when the system returned this stored relation to candidate because the catalogue's own links
   * contradict it (relation-auto.ts). `revokedAt` records that this was taken back; one taken back
   * is not returned again.
   */
  demotedAuto?: RelationDemotion;
}

/** What a returned relation rested on, and what went with it, so taking it back restores both. */
export interface RelationDemotion {
  at: string;
  reason: string;
  /** The parent the entry's own link named instead; absent when the other entry's link decided. */
  ownParentId?: string;
  /** Independent sources that named the two in one sentence, when it was too few that decided. */
  together?: number;
  /** The entry's own link named the parent too, and was removed with the relation. */
  clearedLink?: true;
  /** The parent listed the entry as its variant, and the entry was taken off the list. */
  clearedListing?: true;
  revokedAt?: string;
  revokedReason?: string;
}

export interface RelationAutoDecision {
  at: string;
  reports: number;
  /** Independent sources that state the relation. */
  sources: number;
  /** Independent sources that state a conflicting one. */
  conflictSources: number;
  quotes: { postId: string; passage: string }[];
  checkedAt?: string;
  revokedAt?: string;
  /** Times the system has withdrawn this decision (reapply.ts); from the third it is disputed. */
  flaps?: number;
  /** The most independent evidence it has rested on, at an apply or a withdrawal. */
  peakEvidence?: number;
  revokedReason?: string;
}
