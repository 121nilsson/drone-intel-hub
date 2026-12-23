export interface CollectReport {
  source: string;
  fetched: number;
  stored: number;
  /** Posts suppressed as near-duplicates of something already stored. */
  duplicates: number;
  /** Wall-clock for this source, so a slow host is visible in the activity log. */
  durationMs: number;
  error?: string;
}
/**
 * A catalogue change the pipeline made without an analyst: a report merged into a system, or a
 * new system added. Data only; the server writes it to the ledger (autonomy/catalog-decisions).
 */
export interface CatalogDecision {
  kind: "merged" | "promoted";
  by: "pipeline" | "triage:corroboration" | "triage:adjudication" | "triage:reference";
  droneId: string;
  droneName: string;
  candidateId: string;
  /** Every candidate behind the decision, when more than one was resolved at once. */
  candidateIds?: string[];
  dispatchId?: string;
  /** Per reading merged into an entry that existed, the facts it added: what its undo takes out. */
  readings?: { candidateId: string; added: string[] }[];
  /** Every system the report touched, when it named several. */
  droneIds?: string[];
  confidence: number;
  source: string;
}

export interface ProcessReport {
  processed: number;
  irrelevant: number;
  merged: number;
  /** New systems auto-promoted into the catalog. */
  promoted: number;
  /** Low-confidence candidates auto-discarded. */
  discarded: number;
  queued: number;
  failed: number;
  remaining: number;
  /** Documents leased exclusively by this run - 0 when another worker holds them all. */ leased: number;
  /** Why this batch stopped, when a provider or pipeline error aborted the rest. */
  stopReason?: string;
  /** The batch stopped only because extraction used its share of the day; other loops may call. */
  extractionSpent?: boolean;
  heuristicOnly?: number;
  tier1Calls?: number;
  tier2Calls?: number;
  parseFailures?: number;
  /** The merges and promotions this run made, for the ledger. */
  decisions?: CatalogDecision[];
}

/** Combined report kept for the server job's stored result. */
export interface SyncReport {
  source: string;
  fetched: number;
  relevant: number;
  merged: number;
  queued: number;
  /** Posts suppressed as near-duplicates. Only source rows carry it; see collectSource. */
  duplicates?: number;
  /** Wall-clock for this source. Only source rows carry it. */
  durationMs?: number;
  error?: string;
  /** Only the queue row: what triage resolved this run, for the job line. Absent when nothing. */
  triage?: string;
  /** Only the queue row: what the image step stored or failed to store this run. */
  media?: string;
  /** Only the queue row: posts handed back because a model they were owed did not answer. */
  reread?: string;
}
