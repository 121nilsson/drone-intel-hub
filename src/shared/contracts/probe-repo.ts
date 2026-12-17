/**
 * Known-answer probes (evaluation:probes): the checks one probe produced, as stored in
 * `probe_results` (migration 039). Measurement only; nothing in the catalogue reads them.
 */

/**
 * `error`: the pipeline threw on the post (not an outage), so nothing was graded. Recorded so the
 * post counts as probed and is not picked first again every night; never part of a tally.
 */
export type ProbeCheckKind = "identity" | "figure" | "forbid" | "distractor" | "error";
export type ProbeResult = "ok" | "missed" | "wrong" | "error";

export interface ProbeCheck {
  kind: ProbeCheckKind;
  /** attributeFamily of the semantic key; "identity" for an identity check. */
  family: string;
  semantic?: string;
  expected: string;
  got?: string;
  result: ProbeResult;
  detail?: string;
}

/** One stored check, with the probe it came from. */
export interface ProbeRow extends ProbeCheck {
  pipeline?: string;
  checkDigest?: string;
  prediction?: number;
  runId: string;
  probedAt: string;
  fixtureId: string;
  /**
   * A git fixture as written, a variant of a positive one (probe-mutations.ts), or a post from the
   * audit seed set with the claims a person answered.
   */
  fixtureKind: "positive" | "negative" | "mutation" | "seed";
  /** textLanguage of the post: en, uk, ru, other. */
  language: string;
  /** The model route the probe ran on (probeRoute). */
  route: string;
  /** What the pipeline would have done with the post: auto-merged, auto-promoted, queued, … */
  outcome: string;
}

/** Port for the probe results. Methods throw on a storage failure. */
export interface ProbeRepo {
  record(rows: readonly ProbeRow[]): Promise<void>;
  /** Every row probed in the last `days` days, newest first. */
  since(days: number): Promise<ProbeRow[]>;
  /** When each fixture was last probed, for picking the ones probed longest ago. */
  lastProbed(): Promise<Map<string, string>>;
  /** Delete rows older than `days`; returns how many. */
  prune(days: number): Promise<number>;
}
