import type { DispatchCaptureV1 } from "./capture-contract";
import type { DispatchProcessingV1 } from "./processing-lineage";

/**
 * A raw post/article captured from a monitored source, stored before any AI work.
 * Collection (network) and processing (AI) are decoupled through this record.
 */
export type DispatchStatus =
  | "pending"
  | "processed"
  | "irrelevant"
  | "failed"
  /**
   * A near-duplicate of a post already stored: text stripped, kept only so the archive still
   * shows that this source carried the same story. See entities/dispatch/simhash.ts.
   */
  | "duplicate";

export interface RawDispatch {
  /** `${sourceId}|${externalId}` — the dedupe key, stable across syncs. */
  id: string;
  sourceId: string;
  sourceName: string;
  externalId: string;
  url: string;
  /** Full original text. Emptied for irrelevant dispatches (only the stub is kept for dedupe). */
  text: string;
  publishedAt?: string | undefined;
  createdAt: string;
  status: DispatchStatus;
  processedAt?: string | undefined;
  error?: string | undefined;
  attempts?: number;
  /** Candidate ids and drone ids this dispatch produced — provenance for later cross-referencing. */
  candidateIds?: string[];
  droneIds?: string[];
  outcome?: "auto-merged" | "auto-promoted" | "auto-discarded" | "queued" | undefined;
  /**
   * SimHash fingerprint of `text`, written at collection time. Undefined on documents stored
   * before dedupe existed; those are fingerprinted lazily on read instead.
   */
  contentHash?: string | undefined;
  /** For `status: "duplicate"`: the canonical dispatch this post duplicates. */
  duplicateOf?: string | undefined;
  /** Versioned analysis identity for audit/reprocessing and cache decisions. */
  analysisFingerprint?: string;
  /**
   * Event this post belongs to, when several outlets covered it (entities/dispatch/events.ts).
   * Absent on singletons and on posts the archive has not correlated yet.
   */
  eventId?: string | undefined;
  /**
   * PIPELINE_VERSION this post was last analysed with, whatever engine answered. A post analysed
   * by an older pipeline (or never stamped) is re-analysed in the background; see requeueStale.
   */
  pipelineVersion?: string;
  /**
   * Set while a re-analysis is queued: the next run replaces this post's earlier contribution
   * (its claims and still-pending candidates) instead of adding a second copy of it.
   */
  reanalyze?: boolean;
  /** Optional forward provenance. Absent on historical dispatches; never inferred from other fields. */
  provenance?: DispatchProvenance;
  /** Forward capture declaration written at scheduled collection time. */
  capture?: DispatchCaptureV1;
  processingLineage?: DispatchProcessingV1 | undefined;
  analysis?: {
    schemaVersion: number;
    engine: string;
    model?: string;
    promptVersion?: string;
    analyzedAt: string;
    escalationReasons?: string[];
    /** Specs the evidence brake dropped for this post (quote not found in it). Written only when non-zero. */
    droppedForEvidence?: number;
    /** Dropped specs a repair call re-quoted and kept. Written only when non-zero. */
    requoted?: number;
  };
}

export const MAX_ATTEMPTS = 3;

/**
 * Forward provenance capture, schema 1.0.0.
 *
 * These fields describe where a value came from; they are NOT proof that the provenance was
 * independently verified. Phase 1 never writes the literal "verified": a build id that comes from
 * the environment is registered but unchecked evidence, and a source-declared timestamp stays
 * declared. Keeping that distinction in the type prevents a string from silently becoming proof.
 */
export const DISPATCH_PROVENANCE_SCHEMA_VERSION = "dispatch-provenance-1.0.0";

export type TimestampSemantics =
  "source_published" | "author_declared_created" | "collection_time" | "unknown";

export type ProvenanceEvidence = "declared" | "unverified";

export interface SourceTimestampProvenance {
  /** Exact field the value was read from, e.g. "pubDate" or "record.createdAt". */
  field: string;
  semantics: TimestampSemantics;
  /** Value as it was stored by the adapter, before any downstream normalisation. */
  originalValue?: string;
  evidence: ProvenanceEvidence;
}

export interface BuildIdentityProvenance {
  gitSha?: string;
  buildId?: string;
  source: "build_env" | "runtime_env" | "unavailable";
  evidence: ProvenanceEvidence;
}

export interface HashProvenance {
  algorithmId: "simhash64";
  /** Implementation identity, e.g. a commit-qualified source path. Declared, not verified. */
  implementationVersion: string;
  /** Computed from the collected post text; duplicate stubs strip that text only after hashing. */
  input: "collected_post_text";
  evidence: ProvenanceEvidence;
}

/**
 * Where a piece of work ran. "unknown" is explicit: adapter and collector may run in different
 * processes, and one identity must never be assumed from the other.
 */
export type RuntimeEnvironment = "server" | "client" | "unknown";

export interface ExecutionProvenance {
  environment: RuntimeEnvironment;
  /** Declared build identity, if the environment supplied one. Never independent verification. */
  build?: BuildIdentityProvenance;
}

export interface DispatchProvenance {
  schemaVersion: typeof DISPATCH_PROVENANCE_SCHEMA_VERSION;
  adapterId: string;
  /**
   * "captured" requires an actual timestamp value AND a known execution environment; it never
   * means independently verified. "partial" means some declared metadata exists but not enough
   * to claim a complete declared chain.
   */
  status: "captured" | "partial";
  sourceTimestamp?: SourceTimestampProvenance;
  collectionTimestamp?: string;
  adapterExecution: ExecutionProvenance;
  hashExecution: ExecutionProvenance;
  hash?: HashProvenance;
}

/** The part of dispatch provenance an adapter can honestly supply before storage. */
export type FetchedProvenance = Pick<DispatchProvenance, "adapterId"> &
  Partial<Pick<DispatchProvenance, "sourceTimestamp" | "collectionTimestamp" | "adapterExecution">>;

/** Lineage metadata copied from the dispatch, never recomputed here. */
export interface DispatchHashLineage {
  copiedFrom: "dispatch.contentHash";
  algorithmId: HashProvenance["algorithmId"];
  implementationVersion: string;
  evidence: ProvenanceEvidence;
}
