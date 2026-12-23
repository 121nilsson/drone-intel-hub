import type { PassPathRule } from "@/entities/drone/verifier-paths";
import type { OutputBudget } from "@/shared/contracts/ai-budget";
import type { AuditTally } from "@/shared/contracts/verification";

/**
 * The verifier's identity pass paths as the loop `verification:paths` measures and holds them and
 * as the Autonomy page shows them. The event payloads are
 * what the three ledger kinds carry in `after`; the ledger is the loop's only state.
 */

/** Fewest posts a measurement is made on; fewer is "too few to tell" and decides nothing. */
export const PATH_MIN_POSTS = 60;
/** Most posts one measurement draws. */
export const PATH_MAX_POSTS = 100;

/**
 * - `over`: constructed errors that count passed on so many posts that a rate within the budget is
 *   unlikely (7 of 60, 10 of 100);
 * - `within`: the upper bound of the rate is within the budget (no leak in 59 posts, one in 94);
 * - `unproven`: neither;
 * - `nothing_counts`: every mutation kind aimed at the path has a known leak in the known-answer
 *   baseline, so none counts towards a hold. Measured and shown, never held.
 */
export type PathVerdict = "over" | "within" | "unproven" | "nothing_counts";

/** One mutation kind on a measurement: on how many posts it was built, and on how many it leaked. */
export interface PathKindTally {
  built: number;
  leaked: number;
  /** Counts towards a hold: not a known leak in the baseline (or one that counted when held). */
  counts: boolean;
  /** The baseline knows this kind leaks on this path. */
  knownLeak: boolean;
}

/** `after` of `verifier_path_measured`: the one look a path gets under a verifier version. */
export interface PathMeasurement {
  version: string;
  rule: PassPathRule;
  /** Posts drawn, one claim each. */
  posts: number;
  /** Posts on which a counting kind leaked. */
  leaks: number;
  /** leaks / posts. */
  rate: number;
  /** One-sided 95 % upper bound of the rate. */
  bound: number;
  verdict: PathVerdict;
  /** Every mutation kind aimed at the path, counting or not. */
  kinds: Record<string, PathKindTally>;
  /** The kinds that counted, sorted. */
  counted: string[];
}

/** What a hold would do, set against the readers' output for the day (null: not estimable). */
export interface PathHoldCost {
  /** Claims whose state turns from verified to uncertain. */
  claims: number;
  /** Posts the second reader would read for them, and what that costs by its own estimate. */
  posts: number;
  inputTokens: number;
  /** Budgeted at the reader's per-call output reserve, as the reader budgets it before a call. */
  outputTokens: number;
  budget: OutputBudget;
  /** The output estimate as a share of the readers' output for a day. */
  shareOfCeiling: number;
  /** Claims whose post text could not be read, left out of the token estimate. */
  withoutPost: number;
}

/** `after` of `verifier_path_held`. */
export interface PathHoldRecord {
  version: string;
  rule: PassPathRule;
  /** The measurement that proved it over: its ledger event and its numbers. */
  measurementId: string | null;
  measurementVersion: string;
  posts: number;
  leaks: number;
  rate: number;
  bound: number;
  /** The kinds that counted. They keep counting for the release measurement. */
  counted: string[];
  /** Claims turned uncertain by the hold. */
  claims: number;
  cost: PathHoldCost | null;
  /** Over what the readers have left today: held anyway. */
  overCeiling: boolean;
}

export type PathReleaseBasis = "within" | "owner" | "rule_gone";

/** `after` of `verifier_path_released`. */
export interface PathReleaseRecord {
  /** The verifier version current at the release. */
  version: string;
  rule: string;
  basis: PathReleaseBasis;
  heldSince: string | null;
  heldVersion: string | null;
  /** The later version's measurement that showed the path within budget, for `within`. */
  measurementId: string | null;
}

/** `after` of the heartbeat `verifier_paths_run`: what one night's run found. */
export interface PathRunRecord {
  version: string;
  /** Rules measured tonight. */
  measured: string[];
  /** Rules with too few usable posts, and how many were usable. */
  tooFew: Record<string, number>;
  held: string | null;
  released: string[];
  /** Rules over budget that wait for a later night (one hold a run). */
  waiting: string[];
}

/** Where a path stands. */
export interface PathStanding {
  kind: "passing" | "held";
  /** Held: since when, under which verifier version, by which measurement. */
  since?: string;
  version?: string;
  measurementId?: string | null;
  /** The numbers of the measurement that held it. */
  posts?: number;
  leaks?: number;
  bound?: number;
  /** Claims the hold turned uncertain, as recorded when it was made. */
  claimsAtHold?: number;
}

/** The audit's answers for the claims a path decided at draw: measured, never steering. */
export interface PathAuditView extends AuditTally {
  /** Rows drawn before `verifier_rule` existed have none; the whole audit's count of them. */
  drawnWithoutRule?: number;
}

export interface PathLookView {
  /** The measurement under the current version, else the latest of an earlier one. */
  measurement: PathMeasurement | null;
  /** Whether `measurement` was made under the current verifier version. */
  current: boolean;
  /** The ledger time of that measurement. */
  measuredAt: string | null;
  /**
   * `measured`: a measurement exists under this version; `too_few`: the last run found fewer than
   * the minimum usable posts (`usablePosts` says how many); `not_measured`: nothing yet under this
   * version.
   */
  look: "measured" | "too_few" | "not_measured";
  usablePosts: number | null;
  /** When that run was. */
  lookedAt: string | null;
}

export interface VerifierPathRow {
  rule: PassPathRule;
  label: string;
  meaning: string;
  standing: PathStanding;
  /** The owner released this path under the current version, so it is not held again under it. */
  ownerReleased: boolean;
  look: PathLookView;
  /**
   * The mutation kinds aimed at this path, with whether the known-answer baseline knows each as a
   * leak (such a kind is shown and does not count towards a hold). None counting: the path is
   * measured and shown and cannot be held.
   */
  aimedKinds: { name: string; knownLeak: boolean }[];
  nothingCounts: boolean;
  claims: {
    /** Machine claims whose identity check passes by this path, held or not. */
    onPath: number;
    /** Of those, the ones whose state is verified now: what the path decides. */
    verified: number;
    /** Of those, the ones carrying the held marker. */
    held: number;
  };
  audit: PathAuditView;
}

/** What the Autonomy page's "Verifier paths" panel reads. */
export interface VerifierPathsStatus {
  /** False without a database: the ledger and the catalogue are not there to read. */
  available: boolean;
  reason?: string;
  /** The verifier version the measurements are made under. */
  version: string;
  /** The switch `verifier_path_brake`. Off: nothing is measured, held or released, no marker stands. */
  switchOn: boolean;
  budget: number;
  confidence: number;
  minPosts: number;
  maxPosts: number;
  /** What it is measured against and what it steers, in words the panel can show as they are. */
  measuredAgainst: string;
  steers: string;
  paths: VerifierPathRow[];
  /** Machine claims with a verdict but no rule (written before deterministic-28): no path can hold them. */
  claimsWithoutRule: number;
  /** Machine claims with a verdict. */
  claimsWithVerdict: number;
  /**
   * False when the audit could not be read (a storage failure): each path's `audit` is then empty
   * because nothing was read, not because nothing was audited.
   */
  auditAvailable: boolean;
  /** When the loop last ran, from its heartbeat. */
  lastRunAt: string | null;
}

/**
 * What the Briefing's line reads: only the held paths, from the ledger alone (no catalogue and no
 * audit read). `available: false` says why in a field the caller can switch on: `no_database` is
 * not an error (there is no ledger to hold anything), `failed` is a storage failure to show.
 */
export type HeldVerifierPaths =
  | {
      available: true;
      /** The switch `verifier_path_brake`. Off: no marker stands, whatever the ledger holds. */
      switchOn: boolean;
      held: {
        rule: PassPathRule;
        /** When the hold event was written. */
        since: string;
        /** The verifier version current then. */
        version: string;
        /** Claims the hold turned uncertain, as recorded in the hold event. */
        claims: number;
      }[];
    }
  | { available: false; cause: "no_database" | "failed"; reason: string };
