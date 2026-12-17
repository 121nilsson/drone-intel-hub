import type { AttemptBand, ModelFactors } from "@/entities/ops/ai-metering";
import type { AiUsageRecord } from "./ai-usage-repo";

export interface ModelTariff extends ModelFactors {
  provider: string;
  model: string;
  account: string;
  roles: string[];
  budgetInvalid?: boolean;
}
export type AttemptOutcome = "success" | "unusable" | "http" | "timeout" | "transport";
export interface AiAttempt extends AiUsageRecord {
  requestKey?: string;
  sendOrder?: number;
  reservedInput?: number;
  reservedOutput?: number;
  inputFactor: number;
  outputFactor: number;
  inputSource: ModelFactors["inputSource"];
  outputSource: ModelFactors["outputSource"];
  id: string;
  sentAt: string;
  account: string;
  reportedModel: string | null;
  tier: "tier1" | "tier2" | null;
  band: AttemptBand;
  kind: "first" | "retry" | "fallback";
  outcome: AttemptOutcome;
  durationMs: number;
  callerFunded: boolean;
}
export type AttemptWindow = "today" | "week" | "30d";
export interface AttemptSummary {
  account: string;
  provider: string;
  model: string;
  tier: string;
  purpose: string;
  band: string;
  kind: string;
  callerFunded: boolean;
  sent: number;
  successes: number;
  timeouts: number;
  mismatches: number;
  unknown: number;
  input: number | null;
  output: number | null;
  weightedInput: number | null;
  weightedOutput: number | null;
  mean: number | null;
  p50: number | null;
  p95: number | null;
}
export interface AccountWindow {
  account: string;
  resetMinute: number;
  input: number | null;
  output: number | null;
}
export interface AttemptReport {
  rows: AttemptSummary[];
  accounts: AccountWindow[];
  available: boolean;
}
