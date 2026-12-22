/** What the AI loops cost and what each bought (shared/infra/autonomy/cost-report.server.ts). */
import type { TokenUsageToday } from "@/shared/contracts/verification";

export const COST_WINDOWS = [1, 7, 30] as const;
export type CostWindow = (typeof COST_WINDOWS)[number];

export interface PurposeOutcome {
  /** What was counted, in words, e.g. "claims verified". */
  label: string;
  count: number;
}

export interface CostRow {
  purpose: string;
  calls: number;
  /** Calls whose reply carried no usage; their tokens are in neither total. */
  unmetered: number;
  input: number;
  output: number;
  /** USD for the priced models; null when none of the purpose's models has a price. */
  costUsd: number | null;
  /** Models used in the window that have no price in AI_PRICES. */
  unpriced: string[];
  /** Null: this purpose has no honestly countable product ("no outcome counted"). */
  outcome: PurposeOutcome | null;
  /** Outcomes per 1,000 tokens (input + output); null without an outcome or without tokens. */
  per1kTokens: number | null;
  /** The same totals split by provider and model, biggest spender first. */
  models: CostModelRow[];
}

/** One purpose's share of a window on one provider and model. */
export interface CostModelRow {
  provider: string;
  model: string;
  calls: number;
  unmetered: number;
  input: number;
  output: number;
  /** USD; null when AI_PRICES has no price for this model. */
  costUsd: number | null;
}

/** One purpose on one UTC day, summed over its models. Days without calls have no entry. */
export interface CostDayRow {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  purpose: string;
  calls: number;
  unmetered: number;
  input: number;
  output: number;
  /** USD for the priced models of that day; null when none of them has a price. */
  costUsd: number | null;
}

/** How many UTC days the per-day series covers, today included. */
export const COST_SERIES_DAYS = 14;

/** A daily ceiling and what is used against it; one that could not be read says why. */
export interface CostCeiling {
  id:
    | "reader"
    | "dossier_brief"
    | "gap_search"
    | "image_read"
    | "probe"
    | "incident_read"
    | "incident_backfill";
  name: string;
  /** What stops when the ceiling is reached. */
  stops: string;
  /** How the use is counted, in words. */
  counted: string;
  tokens?: {
    used: { input: number; output: number };
    ceiling: { input: number; output: number };
  };
  searches?: { used: number; ceiling: number };
  /** Set when the use could not be read; the other ceilings are unaffected. */
  unavailable?: string;
}

export interface CostReport {
  generatedAt: string;
  /** Spend against the ceiling the second reader and its judges share; null without a database. */
  today: TokenUsageToday | null;
  /** Every daily ceiling that exists in the code, each with its own use. */
  ceilings: CostCeiling[];
  /** How many prices AI_PRICES holds; 0 means the table shows tokens only. */
  pricesSet: number;
  windows: Record<CostWindow, CostRow[]>;
  /** The last COST_SERIES_DAYS UTC days, oldest first, today last. */
  days: string[];
  /** Per day and purpose; only purpose-days with at least one call. */
  daily: CostDayRow[];
}
