import type { AttemptTotals, LatencyComparison, quotaCost } from "@/entities/ops/route-performance";
import type { Attribution, CostPerVerified, YieldTier } from "@/entities/drone/model-yield";

/** What the AI performance page shows about extraction model routing (model-route-loop.server.ts). */
export interface RouteCandidateRow {
  provider: string;
  model: string;
  /** Verdict-carrying claims credited to this pair in the window. */
  n: number;
  /** Verified share of them; null with no verdicts. */
  rate: number | null;
  lower: number;
  upper: number;
  cost: CostPerVerified | null;
  /** The pair the tier tries first now. */
  first: boolean;
  configured: boolean;
  verified: number;
  totals?: AttemptTotals;
  quota?: NonNullable<ReturnType<typeof quotaCost>>;
  timing: LatencyComparison["candidate"] | null;
  firstSamples: number;
  reason: string;
}

export interface RouteTierRow {
  tier: YieldTier;
  candidates: RouteCandidateRow[];
  /** "configured", or "chosen <date>: <numbers>". */
  why: string;
  /** What the tier's claims could and could not be credited to. */
  attribution: Attribution;
}

export interface ModelRouteReport {
  generatedAt: string;
  /** The model_route switch. Off: stored routes are not read and nothing explores. */
  enabled: boolean;
  /** The share of extraction calls that try the next candidate first (0 when switched off). */
  explorationShare: number;
  windowDays: number;
  tiers: RouteTierRow[];
}
