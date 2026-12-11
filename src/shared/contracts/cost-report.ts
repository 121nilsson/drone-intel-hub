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
}

export interface CostReport {
  generatedAt: string;
  /** Spend against the ceiling the second reader and its judges share; null without a database. */
  today: TokenUsageToday | null;
  /** How many prices AI_PRICES holds; 0 means the table shows tokens only. */
  pricesSet: number;
  windows: Record<CostWindow, CostRow[]>;
}
