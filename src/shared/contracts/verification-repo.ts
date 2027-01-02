import type { StoredEntailmentVerdict } from "@/entities/drone/types";
import type { ImageText } from "@/entities/dispatch/types";
import type { KNOWN_ANSWER_KIND, KnownAnswerRow } from "@/entities/drone/known-answers";
import type { ControlKind } from "@/entities/drone/verifier-controls";
import type { ChallengerControlRow } from "@/entities/drone/challenger";
import type { RealErrorAnswer, RealErrorKind } from "@/entities/drone/real-error-controls";

/**
 * A kind the reader's vote rests on, the challenger's own true control (challenger.ts), or a
 * real-error kind, which is measured only (real-error-controls.ts), or a known answer, which decides
 * whether the reader may hold a verified value (known-answers.ts).
 */
export type StoredControlKind =
  ControlKind | "challenger_true" | RealErrorKind | typeof KNOWN_ANSWER_KIND;

/**
 * Storage the server-side verification jobs (deterministic run, second reader, verifier controls)
 * use. Split into roles so each caller depends only on the operations it uses; the adapters
 * (shared/infra/postgres, shared/infra/null-repos) compose them into VerificationRepo.
 *
 * Nothing here exposes a SQL client or a SQL string: an operation is a thing the domain asks for.
 */

/** One post as the deterministic run reads it from the archive. */
export interface VerificationPostRow {
  id: string;
  sourceName: string | null;
  url: string | null;
  text: string;
  /**
   * What a model read in the post's images, sanitised from the stored jsonb, so a post whose text
   * is empty but whose picture carried the figure can still be checked (entities/dispatch/post-text.ts).
   */
  imageText?: ImageText[];
  contentHash: string | null;
  /** Perceptual hashes of the post's evidence images (entities/media), for independence. */
  photos?: string[];
  /** When the post was published, if it says. */
  publishedAt?: string | null;
  /** The post carries a stored injection flag (entities/dispatch/injection-scan.ts). */
  injectionSuspect?: boolean;
  /** An analyst cleared that flag: the post counts again. */
  injectionCleared?: boolean;
}

/** A post's text with the time it was stored, for choosing the newest first. */
export interface PostTextRow {
  id: string;
  text: string | null;
  created_at: Date;
  /** `irrelevant` when the gate or a retraction has taken the post out. */
  status?: string;
}

/** Reads of the archive's posts. */
export interface VerificationPosts {
  /**
   * The posts the pending claims can be checked against: by id, or by the URL they carry; a post
   * whose text was emptied is returned only by its own id and only while it has a content hash.
   */
  postsForVerification(
    ids: readonly string[],
    urls: readonly string[],
  ): Promise<VerificationPostRow[]>;
  /** The text and storage time of the posts with these ids. */
  postTexts(ids: readonly string[]): Promise<PostTextRow[]>;
  /** The newest posts whose text contains `term`, ignoring case, at most `limit`. */
  postsMentioning(term: string, limit: number): Promise<VerificationPostRow[]>;
  /** The newest posts with text that are filed under this entry, at most `limit`. */
  postsFiledUnder(droneId: string, limit: number): Promise<VerificationPostRow[]>;
  /** The newest processed posts an earlier article reader collected and no second look has marked. */
  postsNeverLookedAt(limit: number): Promise<string[]>;
  /** The newest duplicates that do not say what made them one and have not been compared again. */
  duplicatesNeverLookedAt(limit: number): Promise<string[]>;
  /** The publication date of each of these posts, and whether its page was asked for one; newest first. */
  pageDates(
    ids: readonly string[],
  ): Promise<{ id: string; publishedAt: string | null; asked: boolean }[]>;
}

/** One control the second reader answered (migrations/025, kind from 032). */
export interface ControlRecord {
  /** Which known answer the control carries; see verifier-controls.ts and challenger.ts. */
  kind: StoredControlKind;
  claimId: string;
  droneId: string;
  specKey: string;
  family: string | null;
  language: string | null;
  sourceId: string;
  trueValue: string;
  /** The value the reader was shown: the altered figure, or the true one for the other kinds. */
  alteredValue: string;
  /** The system asked about, when it is not the claim's own; null for the others. */
  askedDroneId: string | null;
  /** The attribute asked about, when it is not the claim's own. */
  askedAttribute?: string | null;
  verdict: StoredEntailmentVerdict;
  span: string | null;
  provider: string;
  model: string;
  entailmentVersion: string;
}

/** What a stored control contributes to the controls' record. */
export interface ControlVerdictRow {
  kind: ControlKind;
  verdict: StoredEntailmentVerdict;
  family: string | null;
  language: string | null;
}

/** The record of verifier controls: measured, never written to the catalogue. */
export interface VerifierControlRecords {
  /** Claims that already have a control for this entailment version, of `kind` or of any kind. */
  askedClaimIds(entailmentVersion: string, kind?: StoredControlKind): Promise<string[]>;
  /** Store one answered control; a claim has at most one of each kind per entailment version. */
  recordControl(control: ControlRecord): Promise<void>;
  /**
   * The second reader's verdicts on the kinds its votes rest on, for this entailment version, with
   * their strata. Never a real-error kind: those move no vote.
   */
  controlVerdicts(entailmentVersion: string): Promise<ControlVerdictRow[]>;
  /** The second reader's verdicts on the real-error kinds, for this entailment version. */
  realErrorVerdicts(entailmentVersion: string): Promise<RealErrorAnswer[]>;
  /** The readers' answers about known answers, for this entailment version. */
  knownAnswerRows(entailmentVersion: string): Promise<KnownAnswerRow[]>;
  /** The challenger's true controls for this entailment version, with the model that answered. */
  challengerVerdicts(entailmentVersion: string): Promise<ChallengerControlRow[]>;
}

/** Tokens spent on the AI verifier today, per purpose. */
export interface VerifierTokenLedger {
  /** Input and output tokens spent today on any of `purposes`. */
  usedToday(purposes: readonly string[]): Promise<{ input: number; output: number }>;
  /** Add one call's tokens to today's total for `purpose`. */
  recordUsage(purpose: string, used: { input: number; output: number }): Promise<void>;
}

/** Retention of dropped posts' text, on the whole archive rather than the cached window. */
export interface IrrelevantTextRetention {
  /**
   * Empties `text` of `irrelevant` dispatches judged before `before` (ISO), at most `limit`, oldest
   * first, and returns how many. Idempotent: an emptied post no longer matches. Each changed row's
   * `rev` moves up by one, so a cached copy written back later conflicts and is replayed onto the
   * emptied document instead of restoring the text.
   */
  emptyExpiredIrrelevantText(before: string, limit: number): Promise<number>;
}

export type VerificationRepo = VerificationPosts &
  VerifierControlRecords &
  VerifierTokenLedger &
  IrrelevantTextRetention;
