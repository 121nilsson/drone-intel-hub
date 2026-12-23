import type { AiAttempt } from "./ai-attempts";
import type { BudgetPolicy, BudgetStatus, Direction } from "@/entities/ops/ai-budget";

export type ProposedAttempt = Omit<
  AiAttempt,
  "durationMs" | "reportedModel" | "outcome" | "input" | "output"
>;
export type Admission =
  | { allowed: true; sentAt: string }
  | {
      allowed: false;
      oversized: boolean;
      direction: Direction;
      scope: "provider" | "account" | "loop";
      retryAt: string;
    };

export interface BudgetCorrection {
  id: string;
  weekStart: string;
  reason: string;
  change: { input: number; output: number } | { undo: string };
}

export interface BudgetRepo {
  preview?(policy: BudgetPolicy): Promise<BudgetStatus>;
  correct(policy: BudgetPolicy, correction: BudgetCorrection): Promise<BudgetStatus>;
  admit(policy: BudgetPolicy, attempt: ProposedAttempt, input: number): Promise<Admission>;
  status(policy: BudgetPolicy): Promise<BudgetStatus>;
  /** The day's weighted output allowance and what each purpose has used of it. */
  outputToday(policy: BudgetPolicy): Promise<OutputToday>;
}

export interface OutputToday {
  /** Null without a weekly output quota. */
  allowance: number | null;
  /** Weighted, since the budget day began; a call without a count stands at its reservation. */
  used: Readonly<Record<string, number>>;
  /** Per purpose, the most one of today's calls set aside, weighted: what the next one may need. */
  reserve: Readonly<Record<string, number>>;
  /** When the next budget day begins, ISO. */
  nextDay: string;
}

/** What a loop has used of its output today, and the most it may use. */
export interface OutputBudget {
  used: number;
  ceiling: number;
  /**
   * "share": the loop's part of a provider account's day, in weighted tokens of that account's
   * calls only. "raw": the loop's own ceiling where no account has a weekly output quota, in raw
   * tokens over every provider.
   */
  kind: "share" | "raw";
  /** For a share, what the loop's next call may set aside, weighted; absent before its first. */
  reserve?: number;
  /** A share's percent of the account's day. */
  percent?: number;
  /** When a share starts again, ISO; a raw ceiling starts again at midnight UTC. */
  resets?: string;
}
export type ProviderBudget = BudgetStatus | { provider: string; account: string; error: string };
