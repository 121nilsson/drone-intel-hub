import type { DispatchCaptureV1 } from "./capture-contract";
import type { DispatchProcessingV1 } from "./processing-lineage";
import type { DispatchMedia } from "@/entities/media/types";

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
  /**
   * Full original text. An irrelevant dispatch keeps it for IRRELEVANT_TEXT_DAYS so the relevance
   * gate can be checked against itself (entities/dispatch/relevance-sample.ts), then it is emptied
   * and only the stub is kept for dedupe.
   */
  text: string;
  publishedAt?: string | undefined;
  createdAt: string;
  status: DispatchStatus;
  processedAt?: string | undefined;
  error?: string | undefined;
  attempts?: number;
  /** Epoch milliseconds. Only this post waits for budget headroom. */
  budgetRetryMs?: number;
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
  /**
   * What made it a duplicate: the same address, a text that adds nothing to the canonical one
   * (copy.ts), or the same photo under a caption that says nothing new (media-step.ts). Absent on those stored before 2027-01-02, when a near fingerprint was enough; each of
   * those is looked at once (ingest/duplicate-look.server.ts).
   */
  duplicateBy?: "url" | "text" | "photo" | undefined;
  /** When such an older duplicate had its text fetched again and compared, and what it was. Once. */
  duplicateLook?: {
    at: string;
    found: "copy" | "other_story" | "unreadable";
    /** The post it had been filed as a copy of. */
    of?: string;
  };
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
   * The PIPELINE_VERSION this post failed under for good (attempt budget spent). The stale sweep
   * skips it until the version changes, so a post that cannot be read is not retried every sync.
   * Cleared when the post is processed.
   */
  failedUnder?: string | undefined;
  /** When that failure was recorded: the stale sweep tries the post once more a week later. */
  failedAt?: string | undefined;
  /**
   * Set while a re-analysis is queued: the next run replaces this post's earlier contribution
   * (its claims and still-pending candidates) instead of adding a second copy of it.
   */
  reanalyze?: boolean;
  /**
   * When the queue handed this post back because a candidate from it was never read by a model.
   * Kept on the post, not the candidate: the re-reading replaces the candidate, so the post is
   * what remembers it was asked, and a post is handed back once.
   */
  unreviewedHandBackAt?: string;
  /**
   * Set while the post's current reading is a fallback: a model was owed and did not answer, so
   * the heuristic or the shallow result was kept ("tier-1 AI unavailable — kept heuristic").
   * `notes` say which, `at` when, `rereads` how often the post was handed back for it. The sync
   * hands such a post back when the queue is clear (requeueDegraded); a reading in which every
   * model answered clears the mark.
   */
  degradedRead?: { at: string; notes: string[]; rereads: number } | undefined;
  /**
   * The images the post carried (entities/media/types.ts). The link is the source's; `asset` is set
   * once the app has stored its own copy. Emptied with the text when an irrelevant post expires.
   */
  media?: DispatchMedia[] | undefined;
  /**
   * Where the post's links point: `tg:<handle>` or a host, the page's own site left out (`linkKeys`). The
   * addresses stand in the markup, which `text` is stripped of. Read by source discovery only.
   * Absent when it linked nowhere, and on posts stored before 2026-12-30.
   */
  linksTo?: string[] | undefined;
  /**
   * The post is its pictures: it has images and less text than the text fingerprint needs
   * (`isMediaLed`). Such a post is kept at collection where a short text-only one is dropped.
   */
  mediaLed?: true | undefined;
  /**
   * Text a model read in the post's images, one entry per image (entities/dispatch/post-text.ts).
   * It is a model's output, kept apart from `text`, which stays what the source wrote. The
   * relevance gate, the extractor, the evidence check and the second reader read both
   * (`postText`); an identity gate reads `text` only.
   */
  imageText?: ImageText[] | undefined;
  /** When the image reader's text sent this post back for analysis. Once per post. */
  imageTextRequeuedAt?: string;
  /** When the post was handed back to have its parts read (requeueForParts). Once per post. */
  partsRequeuedAt?: string;
  /**
   * The version of the frequency reader this post was last read with (BANDS_READER). Absent: the
   * first one. The sync hands a post back whose frequencies a newer one reads otherwise
   * (requeueForBands).
   */
  bandsReader?: number;
  /**
   * The version of the article reader (TEXT_READER) that collected the text. Absent: the first one,
   * which cut text out of articles and read no lists or tables. Such a post is looked at once more
   * (ingest/archive-look.server.ts).
   */
  textReader?: number;
  /** When the archive was looked through and this post judged worth reading again, or not. Once. */
  archiveLook?: {
    at: string;
    found: "article" | "figure" | "nothing" | "restored";
    /** The pipeline version it was judged under: the stale sweep leaves it alone until the next one. */
    version: string;
    /** The text the article's present one replaced, so the owner can put it back. */
    before?: string;
  };
  /** Times its article could not be fetched for that look; it is judged without after a few. */
  archiveTries?: number;
  /**
   * When a web page stored without a publication date was asked for one, and what it stated. Once
   * (ingest/page-dates.server.ts). A page dated when it was collected has none of this.
   */
  pageDate?: {
    at: string;
    found: "date" | "none" | "undone";
    /** Where the date stood, and as the page wrote it. */
    field?: string;
    original?: string;
  };
  /** Times the page could not be fetched for that; it stays without a date after a few. */
  pageDateTries?: number;
  /** Optional forward provenance. Absent on historical dispatches; never inferred from other fields. */
  provenance?: DispatchProvenance;
  /** Forward capture declaration written at scheduled collection time. */
  capture?: DispatchCaptureV1;
  processingLineage?: DispatchProcessingV1 | undefined;
  /**
   * Set when the gap-collection loop searched the web and stored this page, instead of a
   * monitored source's feed: what it was looking for and when. `gapCollected()` reads it; an
   * outlet known only through such posts is not yet an established witness.
   */
  collectedBy?: { loop: "gap"; target: string; query: string; at: string };
  /**
   * A model's reading of a post the relevance gate dropped (or, with `control`, of a post known to
   * be relevant, to measure the reader). `recovered` marks a "yes" that was counted: the post went
   * back to the queue. Whether it was right is read from what the pipeline then made of it.
   */
  relevanceCheck?: RelevanceCheck;
  /**
   * The post carries instruction-like text aimed at a model (injection-scan.ts), found when it was
   * first processed. It is still analysed and its claims still shown; they just no longer vote or
   * count as an independent witness. `logged` is set once the ledger event is written.
   */
  injectionSuspect?: InjectionSuspect | undefined;
  /** An analyst looked at the flag. "cleared" is final: the post is never flagged again. */
  injectionReview?: { verdict: "cleared"; at: string } | undefined;
  /**
   * The learned hint term that was the only reason this post passed the gate. Tracked so a term
   * whose posts rarely name a system is withdrawn.
   */
  admittedByHint?: string;
  /**
   * GATE_VERSION of the relevance gate that last judged the post, kept or dropped. Absent on posts
   * judged before 2026-12-31. A re-read the gate is not asked about leaves it as it was.
   */
  gateVersion?: string;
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
    /** Components, payloads and sensors dropped because their quote is not in the post. */
    droppedObservations?: number;
    /** What the replies listed and how much of it the schema dropped (entities/drone/reply-items.ts). */
    replyItems?: import("../drone/reply-items").ReplyItems;
    /** The post's arm per extraction hint (entities/drone/extraction-hints.ts). */
    hints?: import("../drone/extraction-hints").HintStamp;
  };
}

/** What a model read in one image of a post. */
export interface ImageText {
  /** The asset (SHA-256) it was read from. */
  asset: string;
  text: string;
  /** The vision model that read it, and its provider: the reader whose controls vouch for it. */
  model: string;
  provider?: string;
  at: string;
}

export interface InjectionSuspect {
  at: string;
  patterns: string[];
  logged?: true;
}

export interface RelevanceCheck {
  at: string;
  verdict: "yes" | "no";
  model: string;
  /** True when the post was a known-relevant control, shown to the reader the same way. */
  control?: true;
  recovered?: { name: string; quote: string };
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
