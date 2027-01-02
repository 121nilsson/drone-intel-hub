import type { OutputBudget } from "./ai-budget";
import type { FormalGate } from "@/entities/drone/audit-design";
import type { EntailmentAgreement } from "@/entities/drone/entailment";
import type {
  ControlKind,
  ControlStratum,
  ControlSummary,
  TrueControlSummary,
} from "@/entities/drone/verifier-controls";
import type { RealErrorSummary } from "@/entities/drone/real-error-controls";
import type { VerificationCoverage } from "@/entities/drone/verification";
import type {
  StoredEntailmentVerdict,
  VerificationKind,
  VerificationState,
} from "@/entities/drone/types";

/**
 * What a verification run reports back to the Autonomy page.
 *
 * The page never reads the verifier's internals: it asks for a run and receives counts, coverage
 * and the claims worth a look. Every score is reported next to the coverage it was measured over,
 * because 100 % precision on four checked claims says nothing about the catalogue.
 */
export interface VerificationSummary {
  at: string;
  /** Claims the run examined (not already at the current verifier version). */
  checked: number;
  /** Entries whose stored copy was re-written. */
  changed: number;
  /** Claims with a source post that is no longer in the archive, so evidence could not be located. */
  missingText: number;
}

/**
 * The four counts a run records before and after it, so a verifier change that lowers the
 * verified share on purpose is on the record as a step, not read later as a regression.
 */
export interface VerificationCoverageCounts {
  verified: number;
  uncertain: number;
  rejected: number;
  unverified: number;
}

/**
 * What one run records in the ledger: its own counts plus the catalogue's coverage before and
 * after it, so the coverage trend - and the drop a stricter verifier causes on purpose - is on
 * the record.
 */
export interface VerificationRunRecord extends VerificationSummary {
  verifierVersion: string;
  before: VerificationCoverageCounts;
  after: VerificationCoverageCounts;
}

export interface VerificationRunReport extends VerificationSummary {
  ran: boolean;
  reason?: string;
  /** Counts over the whole catalogue, not just the claims this run touched. */
  coverage: VerificationCoverage;
  /** Share of machine-checked claims that reached a definite verdict (verified or rejected). */
  decided: number;
  /** Rejected claims: the source or the arithmetic contradicts them. */
  rejected: number;
  /** Uncertain claims: stored and shown, but not counted as machine-checked fact. */
  uncertain: number;
  /** Distinct outlets per verified claim, median. 0 when nothing is verified. */
  medianIndependentSources: number;
  /** Claims a reader should look at first: rejected, then uncertain. Bounded by `truncated`. */
  exceptions: VerificationExceptionRow[];
  exceptionCount: number;
  truncated: boolean;
}

/** One claim off the happy path, flattened for the wire. */
export interface VerificationExceptionRow {
  droneId: string;
  droneName: string;
  specKey: string;
  specLabel: string;
  value: string;
  source: string;
  date: string;
  state: VerificationState;
  /** The failed check, or the uncertain check that matters most. */
  checkKind?: VerificationKind;
  detail?: string;
  evidence?: string;
  sourceId?: string;
  independentSources: number;
  verifierVersion: string;
}

/** A JSON value as the ledger stores it in a jsonb column. */
export type LedgerJson =
  string | number | boolean | null | LedgerJson[] | { [key: string]: LedgerJson };

/**
 * One line in the autonomy ledger (migrations/018). Each decision an autonomous step took - or
 * deliberately withheld - is recorded once, with what it changed and whether it was reversed, so
 * the loop can be measured and rolled back without reading the whole catalogue.
 */
export interface AutonomyEvent {
  id: string;
  at: string;
  action: AutonomyEventKind;
  /** Who acted, specifically: "verifier:deterministic-3", a rule id, a model. */
  actor: string;
  actorKind: AutonomyActorKind;
  /** What the event is about: a collection and a document id (or "catalogue" for a whole run). */
  targetCollection: string;
  targetId: string;
  category?: string;
  verdict?: string;
  before?: LedgerJson;
  after?: LedgerJson;
  reason?: string;
  confidence?: number;
  reversible: boolean;
  /** The event that undid this one. */
  reversedBy?: string;
  /** Groups the events one run or one promotion produced. */
  correlationId?: string;
}

/**
 * The kinds something actually writes. A kind is added in the same change as its writer: a kind
 * nothing emits makes "nothing was rejected" indistinguishable from "no one wrote the event".
 */
export const AUTONOMY_EVENT_KINDS = [
  "verification_run",
  "verdicts_rejudged",
  "rule_probation_started",
  "rule_replay_requested",
  "verifier_control_run",
  "source_reenabled",
  "source_discovered",
  "source_discovery_withdrawn",
  "assertion_frame_check",
  "correction_applied",
  "correction_unapplied",
  "entailment_vote_applied",
  "entailment_vote_unapplied",
  "entailment_objection_applied",
  "entailment_objection_unapplied",
  "entailment_hold_applied",
  "entailment_hold_released",
  "figure_kind_held",
  "figure_kind_released",
  "image_vote_applied",
  "image_vote_unapplied",
  "alias_auto_applied",
  "alias_auto_unapplied",
  "alias_auto_demoted",
  "alias_demotion_withdrawn",
  "merge_auto_applied",
  "merge_auto_unapplied",
  "split_auto_applied",
  "split_auto_unapplied",
  "family_class_auto_applied",
  "family_class_auto_unapplied",
  "scope_auto_applied",
  "scope_auto_unapplied",
  "flight_profile_auto_applied",
  "flight_profile_auto_unapplied",
  "entry_auto_retired",
  "entry_auto_restored",
  "relation_auto_applied",
  "relation_auto_unapplied",
  "relation_auto_demoted",
  "relation_demotion_withdrawn",
  "maker_quote_added",
  "maker_quote_withdrawn",
  "spec_key_mapped",
  "spec_key_unmapped",
  "spec_keys_reviewed",
  "taxonomy_alias_applied",
  "taxonomy_alias_withdrawn",
  "taxonomy_candidates_settled",
  "origin_auto_applied",
  "origin_auto_unapplied",
  "origin_fill_recounted",
  "candidate_auto_merged",
  "candidate_merge_withdrawn",
  "candidate_auto_promoted",
  "rule_auto_activated",
  "rule_quarantined",
  "system_reviewed",
  "identity_invariants_run",
  "identity_jury_run",
  "entry_kind_run",
  "relevance_miss_recovered",
  "relevance_hint_learned",
  "relevance_hint_withdrawn",
  "ai_budget_corrected",
  "ai_budget_deferred",
  "ai_budget_resumed",
  "model_route_applied",
  "model_route_unapplied",
  "pipeline_reread_held",
  "pipeline_reread_released",
  "extraction_hint_trial_started",
  "extraction_hint_applied",
  "extraction_hint_unapplied",
  "extraction_hint_set_aside",
  "gap_searched",
  "gap_search_undone",
  "injection_suspected",
  "duplicate_marked_distinct",
  "duplicate_distinct_withdrawn",
  "queue_set_aside",
  "alias_set_aside",
  "image_removed",
  "image_verdict_set",
  "image_mark_set",
  "people_filter_set_aside",
  "people_filter_released",
  "people_filter_version_adopted",
  "people_filter_version_withdrawn",
  "junk_filter_set_aside",
  "junk_filter_released",
  "junk_filter_version_adopted",
  "junk_filter_version_withdrawn",
  "picture_kind_set_aside",
  "picture_kind_released",
  "picture_kind_version_adopted",
  "picture_kind_version_withdrawn",
  "image_resemblance_withdrawn",
  "image_copies_found",
  "image_copies_withdrawn",
  "media_sweep_run",
  "image_reading_run",
  "image_text_added",
  "image_reader_control_run",
  "notification_sent",
  "catalog_repaired",
  "verifier_path_measured",
  "verifier_path_held",
  "verifier_path_released",
  "verifier_paths_run",
  "degraded_read_requeued",
  "archive_posts_requeued",
  "archive_texts_restored",
  "duplicates_reopened",
  "pages_dated",
  "page_dates_withdrawn",
  "external_answer_added",
  "external_answer_withdrawn",
  "incidents_read",
  "incidents_withdrawn",
  "incidents_put_back",
  "incident_reading_run",
  "switch_changed",
] as const;
export type AutonomyEventKind = (typeof AUTONOMY_EVENT_KINDS)[number];

/**
 * Withdrawal kind -> the applied kind it takes back. Defined once: the ledger writer reads it to
 * set `reversed_by` on the applied event the withdrawal undoes (same target), so a loop's
 * survival and reversal rate can be read from the ledger.
 */
export const WITHDRAWAL_OF: Readonly<Partial<Record<AutonomyEventKind, AutonomyEventKind>>> = {
  alias_auto_unapplied: "alias_auto_applied",
  alias_demotion_withdrawn: "alias_auto_demoted",
  relation_auto_unapplied: "relation_auto_applied",
  relation_demotion_withdrawn: "relation_auto_demoted",
  maker_quote_withdrawn: "maker_quote_added",
  merge_auto_unapplied: "merge_auto_applied",
  split_auto_unapplied: "split_auto_applied",
  family_class_auto_unapplied: "family_class_auto_applied",
  scope_auto_unapplied: "scope_auto_applied",
  flight_profile_auto_unapplied: "flight_profile_auto_applied",
  entry_auto_restored: "entry_auto_retired",
  correction_unapplied: "correction_applied",
  entailment_vote_unapplied: "entailment_vote_applied",
  entailment_objection_unapplied: "entailment_objection_applied",
  entailment_hold_released: "entailment_hold_applied",
  figure_kind_released: "figure_kind_held",
  image_vote_unapplied: "image_vote_applied",
  spec_key_unmapped: "spec_key_mapped",
  taxonomy_alias_withdrawn: "taxonomy_alias_applied",
  origin_auto_unapplied: "origin_auto_applied",
  source_discovery_withdrawn: "source_discovered",
  relevance_hint_withdrawn: "relevance_hint_learned",
  model_route_unapplied: "model_route_applied",
  extraction_hint_unapplied: "extraction_hint_applied",
  duplicate_distinct_withdrawn: "duplicate_marked_distinct",
  verifier_path_released: "verifier_path_held",
  external_answer_withdrawn: "external_answer_added",
  gap_search_undone: "gap_searched",
  archive_texts_restored: "archive_posts_requeued",
  page_dates_withdrawn: "pages_dated",
  incidents_withdrawn: "incidents_read",
  image_copies_withdrawn: "image_copies_found",
  people_filter_released: "people_filter_set_aside",
  people_filter_version_withdrawn: "people_filter_version_adopted",
  junk_filter_released: "junk_filter_set_aside",
  junk_filter_version_withdrawn: "junk_filter_version_adopted",
  picture_kind_released: "picture_kind_set_aside",
  picture_kind_version_withdrawn: "picture_kind_version_adopted",
  candidate_merge_withdrawn: "candidate_auto_merged",
};

/**
 * Kinds that only say a loop ran. They are pruned; every other kind is a decision and kept
 * forever, because a later event's `reversed_by` may point at it.
 */
export const HEARTBEAT_EVENT_KINDS: readonly AutonomyEventKind[] = [
  "verification_run",
  "verifier_control_run",
  "identity_invariants_run",
  "identity_jury_run",
  "entry_kind_run",
  "media_sweep_run",
  "image_reading_run",
  "image_reader_control_run",
  "verifier_paths_run",
  "incident_reading_run",
];

/** Mirrors the actor_kind check constraint in migrations/018. */
export const AUTONOMY_ACTOR_KINDS = [
  "heuristic",
  "ai",
  "verifier",
  "rule",
  "audit",
  "analyst",
  "system",
] as const;
export type AutonomyActorKind = (typeof AUTONOMY_ACTOR_KINDS)[number];

/** The auditor's answer to "does the post state this value for this attribute of this system?" */
export type AuditAnswer = "yes" | "no" | "cannot_tell";

/** One claim as the auditor sees it: a snapshot taken when it was drawn. */
export interface AuditItem {
  id: string;
  batchId: string;
  position: number;
  droneId: string;
  droneName: string;
  specLabel: string;
  value: string;
  evidence?: string;
  source: string;
  sourceId?: string;
  /** The post as it was when drawn; absent when the claim has no archived post. */
  postText?: string;
  language: string;
  family: string;
  answer?: AuditAnswer;
  obviouslyWrong: boolean;
  readVia?: "original" | "translation";
  /** The sampled claim this presentation belongs to; a re-asked claim keeps its unit. */
  sampleUnitId?: string;
}

/**
 * A hidden control the auditor answered "yes". `altered` controls carry a figure the post does
 * not contain and cannot be disputed; `misread` ones, from the first sessions, rest on the
 * identity check and can be (`disputed`), after which they void nothing.
 */
export interface AuditFailedControl {
  id: string;
  batchId: string;
  droneName: string;
  specLabel: string;
  value: string;
  evidence?: string;
  source: string;
  sourceId?: string;
  kind: "altered" | "misread";
  disputed: boolean;
}

/**
 * A claim the person answered and the second reader contradicted: "yes" against its opposing
 * verdict (contradicted, not found, or the legacy "unsupported"), or "no" against its "supported".
 * Shown so the person can look again and say who was right; the first answer is never replaced.
 * Only the reading that existed when the claim was drawn is compared; a later reading is shown
 * apart, with its time (`readerAfterDraw`).
 */
export interface AuditDisagreement {
  id: string;
  droneId: string;
  droneName: string;
  specLabel: string;
  value: string;
  evidence?: string;
  source: string;
  /** The post as it was when drawn. */
  postText?: string;
  answer: "yes" | "no";
  reader: Exclude<StoredEntailmentVerdict, "uncertain">;
  /** The passage the reader gave as its reason, when it was found in the post. */
  readerSpan?: string;
  /** Why the reader's verdict was downgraded or could not be given. */
  readerNote?: string;
  /** When the reader read the claim (not when the snapshot was stored). */
  readerEvaluatedAt?: string;
  /** A reading made after the draw: shown with its time and never counted as the one at draw. */
  readerAfterDraw?: Array<{
    verdict: StoredEntailmentVerdict;
    evaluatedAt: string;
    beforeHumanAnswer: boolean;
  }>;
  secondLook?: AuditSecondLook;
}

/** stands: the first answer was right. reader_right: the reader caught what it missed. */
export type AuditSecondLook = "stands" | "reader_right";

/** Answers counted for one slice of the audit (overall, a language, a family). */
export interface AuditTally {
  /** Answered yes or no; "cannot tell" is excluded. */
  answered: number;
  /** Answered "no": the post does not state it. */
  errors: number;
  cannotTell: number;
  /** One-sided 95% upper bound on the error rate. */
  upperBound: number;
}

/** The formal evaluation as the page shows it: the design's single analysis and its progress. */
export interface AuditFormalStatus extends FormalGate {
  /** audit_batches.id of the frozen design. */
  designId: string;
  /** Units whose answers were all voided and that wait to be asked again. */
  retryPending: number;
  /** When its counted answers were given. Absent with none, or where the times were not read. */
  answeredBetween?: AnswerPeriod;
}

/** The first and the last answer behind a figure, ISO times: an old audit is an old measurement. */
export interface AnswerPeriod {
  from: string;
  to: string;
}

/** What the sequential look at the old, non-probability draws would have said. Never the gate. */
export interface AuditInterim {
  decision: "pass" | "fail" | "continue" | "not_proven";
  decidedAt?: number;
}

export interface AuditStatus {
  /** False when the server has no database; the audit needs one. */
  available: boolean;
  /**
   * The gate against the 5% low-risk budget (plan §4.5): the formal evaluation's single analysis.
   * `continue` until a formal sample is drawn and fully answered. `incomplete` means the exact
   * bound could not be computed and is never a pass.
   */
  decision: "pass" | "fail" | "continue" | "not_proven" | "incomplete";
  /**
   * The formal evaluation: a frozen probability sample of the verified claims. Present once drawn.
   * The tallies below it cover every counted answer, the legacy draws included, and are information.
   */
  formal?: AuditFormalStatus;
  /** The old 100/150/200 look at the first draws, kept as information because it is not a valid test. */
  interim?: AuditInterim;
  budget: number;
  overall: AuditTally;
  /** When the answers in `overall` were given. */
  answeredBetween?: AnswerPeriod;
  byLanguage: Array<AuditTally & { language: string }>;
  byFamily: Array<AuditTally & { family: string; alarm: boolean }>;
  /** Answered via machine translation: weaker independence, reported apart. */
  viaTranslation: number;
  obviouslyWrong: number;
  /** Hidden controls answered "yes", disputed or not; each voids the answers around it. */
  failedControls: AuditFailedControl[];
  /** Answers not counted because a standing failed control sits next to them. */
  voidedAnswers: number;
  /** The next claim waiting for an answer, with its post. */
  next?: AuditItem;
  /** How many claims are waiting. */
  openCount: number;
  seed: { size: number; answered: number; frozen: boolean };
  /**
   * The second reader measured against the person: on every answered claim it has also read,
   * how its verdicts line up. Absent until the two overlap.
   */
  reader?: {
    /** The reading that existed when each claim was drawn: the only one that counts as "at draw". */
    agreement: EntailmentAgreement;
    /** Readings made after the draw, apart and labelled; `blind` = before the person answered. */
    afterDraw?: { agreement: EntailmentAgreement; measured: number; blind: number };
    /** Readings written before they were tied to a claim version; shown, never counted as at-draw. */
    legacy?: { agreement: EntailmentAgreement; measured: number };
    /** Claims both answered (yes/no) and read by the reader. */
    measured: number;
    /**
     * Of those, claims that name no extractor model, so the reader may have graded its own
     * reading. Shown, so the measurement says how independent it was.
     */
    independenceUnknown: number;
    /** Upper 95% bound on how often the reader's "supported" is a claim the post does not state. */
    supportedErrorBound: number;
  };
  /** Verified claims with a post never drawn; counted only when asked for (a catalogue scan). */
  undrawn?: number;
}

/**
 * Runs deterministic verification over the catalogue, wherever the storage in use says it must
 * run: on the server against the whole archive (PostgreSQL), or in the browser over its own store.
 * A page asks for the run; services.tsx chooses where it happens.
 */
export interface VerificationRunner {
  run(): Promise<VerificationRunReport>;
  /**
   * Run the second reader now rather than at the next hourly run. Needs the server database;
   * throws without one.
   */
  runSecondReader(): Promise<SecondReaderRun>;
  /** Today's spend against the daily ceiling; null where the reader cannot run. */
  tokenUsageToday(): Promise<OutputBudget | null>;
}

/** What one run of the second reader did (shared/infra/verification/entailment.server.ts). */
export interface SecondReaderRun {
  ran: boolean;
  reason: string;
  posts: number;
  /** Posts read for claims the checks verified, after the others and not counted among them. */
  verifiedPosts?: number;
  claims: number;
  supported: number;
  /** The reader opposed the claim: contradicted + not found. */
  unsupported: number;
  contradicted: number;
  notFound: number;
  uncertain: number;
  /** Posts with a claim left for a later run, for whatever reason. */
  deferred: number;
  /** Posts nothing was read of: readers took a question and none answered it. */
  unanswered: number;
  /** Posts nothing was read of: every reader that may read them was paused or turned them down. */
  noReader: number;
  tokens: { input: number; output: number };
}

/** What one run of the verifier controls did (shared/infra/verification/controls.server.ts). */
export interface VerifierControlRun {
  ran: boolean;
  reason: string;
  /** No control was due: the run did what there was to do. */
  nothingDue?: boolean;
  asked: number;
  supported: number;
  unsupported: number;
  uncertain: number;
  /** A "supported" on an altered figure or on a system the post does not name. */
  falseSupports: number;
  /** A "contradicted" on a true claim shown as it is. */
  falseObjections: number;
  /** How many of the answered controls were of each kind. */
  byKind: Record<ControlKind, number>;
  /** Real-error controls answered, apart from the counts above: they move no vote. */
  realErrors: { asked: number; supported: number };
  /** Known answers put to the readers, apart too: they decide the hold on verified values. */
  knownAnswers: { asked: number; contradicted: number };
  tokens: { input: number; output: number };
}

/** The verifier controls' record for the current entailment version, overall and per stratum. */
export interface VerifierControlsStatus {
  /** The altered-figure controls: a "supported" is a false support. */
  summary: ControlSummary;
  /** Controls about a system the post does not name: a "supported" is a false support. */
  wrongSystem: ControlSummary;
  /** Right claims shown unaltered: a "contradicted" is a false objection. */
  trueControls: TrueControlSummary;
  /** Controls shaped like the errors real claims have, per kind. Measured only. */
  realErrors: RealErrorSummary[];
  strata: ControlStratum[];
}
