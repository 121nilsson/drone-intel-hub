import type { DispatchHashLineage } from "@/entities/dispatch/types";
import type {
  Candidate,
  CandidateQuality,
  Drone,
  Extraction,
  ExtractedSpec,
  SystemExtraction,
} from "@/entities/drone/types";
import {
  ProviderOutageError,
  type IntelExtractor,
  type ProcurementExtractor,
} from "@/shared/contracts/ai";
import type {
  CandidateRepository,
  DroneRepository,
  ProcurementRepository,
} from "@/shared/contracts/repository";
import type { TaxonomyCandidateRepository, TaxonomyRepository } from "@/shared/contracts/taxonomy";

export interface PipelineDeps {
  tier1: IntelExtractor;
  tier2: IntelExtractor;
  /** Local heuristic engine used when an AI tier throws (provider outage), so ingestion never hard-fails. */
  fallback?: IntelExtractor;
  /** Mandatory deterministic first pass in production. */
  heuristic?: IntelExtractor;
  heuristicFirst?: boolean;
  /**
   * Analyst override: spend tier-2 budget even when automatic gates are satisfied.
   */
  forceDeepAnalysis?: boolean;
  /**
   * Rethrow a ProviderOutageError instead of degrading to the heuristic result. Set by queue
   * processors: a degraded result there is recorded as final and never re-analysed, so during an
   * outage the post must stay pending for a later run instead. An interactive paste leaves it
   * unset and gets the degraded result with a note.
   */
  deferOnOutage?: boolean;
  /**
   * The extraction-hint stamp a post would get (entities/drone/extraction-hints.ts). When the
   * tier-1 call throws and the heuristic's answer is kept, the pipeline stamps the post with it
   * as a failed read, so a hint that breaks the model's answer loses those posts to its own arm.
   */
  hintStamp?: (raw: string) => import("@/entities/drone/extraction-hints").HintStamp | undefined;
  drones: DroneRepository;
  candidates: CandidateRepository;
  /**
   * The verifier pass paths held now (verification-held.ts). Set only by the server entry of
   * ingest, from the ledger: a new claim on a held path is written held. Absent in the browser,
   * which has no ledger, and then nothing is marked.
   */
  held?: ReadonlySet<string>;
  /** When set, unknown propulsion terms are queued for an analyst. Absent in tests and older callers. */
  taxonomyCandidates?: TaxonomyCandidateRepository;
  /**
   * The stored taxonomy (seed terms plus every alias mapped or term promoted on the Taxonomy page).
   * Normalization reads it, so a mapping reaches the next report. Absent: the seed terms only.
   */
  taxonomies?: Pick<TaxonomyRepository, "terms">;
  /** Receives contract/deal figures routed out of drone specs. Absent in tests and older callers. */
  procurements?: ProcurementRepository;
  /**
   * File each figure of a multi-system post under the system in whose region its quote stands
   * (region-filing.ts, variant A of docs/plans/two-step-extraction.md). Off in production: only
   * the offline comparison (scripts/variant-compare.ts) sets it, until it shows A does better.
   */
  regionFiling?: boolean;
  /**
   * Fills buyer/programme/announcement metadata for a post that carried a financial figure. Only
   * called when there is a procurement to enrich, so posts without a deal cost no model call.
   */
  procurementExtractor?: ProcurementExtractor;
  escalationThreshold: number;
  autoMergeThreshold: number;
  /** Unset disables auto-promotion; every new system then waits for review. */
  autoPromoteThreshold?: number;
  /** Unset disables auto-discard. */
  autoDiscardThreshold?: number;
}

export interface AnalysisContext {
  processingAttempt?: import("@/entities/dispatch/processing-lineage").ProcessingAttemptV1;
  dispatchId?: string;
  url?: string;
  publishedAt?: string;
  /** SimHash of the post text (RawDispatch.contentHash), carried onto each claim's lineage. */
  contentHash?: string;
  /** Declared implementation identity copied from the dispatch, never recomputed here. */
  hashProvenance?: DispatchHashLineage;
  /** Outlet keys the post attributes its content to (entities/dispatch/attribution.ts). */
  origins?: string[];
  /** Perceptual hashes of the post's evidence images (entities/media), at most 8. */
  photos?: string[];
  /** The post was flagged as instruction-like text (entities/dispatch/injection-scan.ts). */
  injectionSuspect?: boolean;
  /**
   * Set with `imageText` when the text handed to `runTwoTier` is the joined `postText`: the post's
   * own words alone, which the candidate keeps as its `raw` and the verifier reads first.
   */
  ownText?: string;
  /** Only what a model read in the post's images (`imageTextOf`); the verifier marks claims that rest on it. */
  imageText?: string;
}

export type PipelinePrimaryResult =
  | { kind: "auto-merged"; droneId: string; candidate: Candidate; trace?: PipelineTrace }
  | { kind: "auto-promoted"; droneId: string; candidate: Candidate; trace?: PipelineTrace }
  | { kind: "auto-discarded"; candidate: Candidate; trace?: PipelineTrace }
  | { kind: "queued"; candidate: Candidate; trace?: PipelineTrace };

/**
 * What the run actually did, per item.
 *
 * Reporting rather than deciding: nothing branches on these fields, and they exist so the queue
 * can print "used the heuristic engine, escalated to tier 2, found 3 systems" instead of an
 * aggregate that hides which post behaved how.
 */
export interface PipelineTrace {
  /** The deterministic first pass ran. */
  heuristic: boolean;
  /** Which engines answered, e.g. "heuristic+t1+t2", "heuristic+t2", or "t1(heuristic)". */
  engines: string[];
  /** A tier that was called and failed, degrading to a deterministic result. */
  degraded: string[];
  /** Why the escalation gates fired (see extraction-gates). */
  reasons: string[];
  /** Specs the extraction produced, and systems it identified. */
  specs: number;
  systems: number;
  /** New specs written onto an existing catalog entry. Merge path only. */
  specsMerged?: number;
  /** Extraction rejected as not a system name before the promote gate. */
  rejected?: boolean;
  /** Specs the evidence brake dropped because their quote is not in the post. Written only when non-zero. */
  droppedForEvidence?: number;
  /** Dropped specs a repair call re-quoted and kept. Written only when non-zero. */
  requoted?: number;
  /** Components, payloads and sensors dropped because their quote is not in the post. */
  droppedObservations?: number;
  /** With region filing: figures moved to, dropped for, or filed under another system's region. */
  regions?: { moved: number; dropped: number; unplaced: number; filed: number };
}

export type PipelineResult = PipelinePrimaryResult & {
  relatedCandidates?: Candidate[];
  droneIds?: string[];
};
