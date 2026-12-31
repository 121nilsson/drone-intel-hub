import type { PerformanceHistory } from "./ai-performance";
import type { RouteAttempt } from "@/entities/ops/route-performance";
import type { BudgetRepo } from "./ai-budget";
import type { AiAttempt, AttemptWindow, AttemptSummary, AccountWindow } from "./ai-attempts";
/**
 * Every completed call through the server-side AI proxy, counted per UTC day, purpose, provider and
 * model (migrations/031). It measures spend; it is not the daily ceiling, which keeps its own
 * counter (`ai_token_usage`, VerificationRepo.usedToday) and is never read from here.
 */

/**
 * Why a call was made. Closed on purpose: a caller that states none is recorded as `unlabelled`,
 * so a new caller shows up in the report instead of vanishing into a known purpose.
 */
export const AI_PURPOSES = [
  "extraction_tier1",
  "extraction_tier2",
  "requote",
  "adjudication",
  "evaluation_adjudication",
  "contradiction",
  "procurement",
  "translate",
  "briefing",
  "dossier_brief",
  "identity",
  "spec_key",
  "jury",
  "entailment",
  "controls",
  "relevance",
  "image_read",
  "image_controls",
  "image_review",
  "incident_read",
  "incident_backfill",
  "probe",
  "challenge",
  "figure_kind",
] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];

/** What the table holds for a call without a stated (or with an unknown) purpose. */
export const UNLABELLED = "unlabelled";

/** One completed call. Tokens are null when the provider reported none: never an estimate. */
export interface AiUsageRecord {
  purpose: string;
  provider: string;
  model: string;
  input: number | null;
  output: number | null;
}

/** One stored row: the calls of one purpose on one provider and model on one UTC day. */
export interface AiUsageRow {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  purpose: string;
  provider: string;
  model: string;
  calls: number;
  /** Calls whose reply carried no usage; their tokens are not in `input` and `output`. */
  unmetered: number;
  /** Tokens of the metered calls only. */
  input: number;
  output: number;
}

export interface AiUsageRepo {
  budget?: BudgetRepo;
  dashboardHistory?(
    start: Date,
    until: Date,
    weeks: Record<string, string>,
  ): Promise<PerformanceHistory>;
  routeAttempts?(start: Date, end: Date): Promise<RouteAttempt[]>;
  /** SQL implementations write both projections in one statement. */
  recordAttempt?(attempt: AiAttempt): Promise<void>;
  performance?(window: AttemptWindow, accounts: AccountWindow[]): Promise<AttemptSummary[]>;
  /** Add one call to its row. Throws on a storage failure; the proxy's recorder catches it. */
  record(call: AiUsageRecord): Promise<void>;
  /** Rows of the last `days` UTC days including today, oldest first. */
  since(days: number): Promise<AiUsageRow[]>;
}
