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
      scope: "provider" | "account";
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
}
export type ProviderBudget = BudgetStatus | { provider: string; account: string; error: string };
