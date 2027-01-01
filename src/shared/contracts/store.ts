import type { QueuedCandidate } from "@/entities/drone/queue-standing";
import type { SettledFacts } from "@/entities/drone/settled-facts";
import type { Candidate, Drone } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { DispatchStatus, RawDispatch } from "@/entities/dispatch/types";
import type { Procurement } from "@/entities/procurement/types";

import type { StoredTaxonomyTerm, TaxonomyCandidate } from "@/entities/normalization/taxonomy";

/** One list so a new collection fails the build until every store handles it. */
export const COLLECTIONS = [
  "drones",
  "candidates",
  "sources",
  "dispatches",
  "procurements",
  "taxonomies",
  "taxonomy_candidates",
] as const;

export type Collection = (typeof COLLECTIONS)[number];

export interface CollectionMap {
  drones: Drone;
  candidates: Candidate;
  sources: MonitoredSource;
  dispatches: RawDispatch;
  procurements: Procurement;
  taxonomies: StoredTaxonomyTerm;
  taxonomy_candidates: TaxonomyCandidate;
}

export interface Snapshot {
  drones: Drone[];
  candidates: Candidate[];
  sources: MonitoredSource[];
  dispatches: RawDispatch[];
  procurements: Procurement[];
  taxonomies: StoredTaxonomyTerm[];
  taxonomy_candidates: TaxonomyCandidate[];
}

/** A document together with the revision of the stored copy it was read from. */
export interface VersionedDoc<T> {
  doc: T;
  /** Monotonic per-document revision. 0 means the stored copy has never been updated. */
  rev: number;
  /**
   * Differs after every write of the stored row, also one that leaves `rev` as it was: an entry
   * deleted and added again is back at revision 0, and a repair made in SQL may not raise it. Only
   * for telling whether a held copy is still the stored one (`loadUpdated`); writes go by `rev`.
   * Absent when the store cannot tell.
   */
  version?: string;
}

/** Which copy of a document is stored, without the document. */
export interface DocumentVersion {
  id: string;
  version: string;
}

/**
 * Thrown by `DocumentStore.put` when the stored revision no longer matches `expectedRev`.
 *
 * The caller read a copy that another writer has since replaced. Its write was not applied, and
 * it must reload and reapply the change rather than overwrite the other writer's document.
 */
export class DocumentConflictError extends Error {
  constructor(
    readonly collection: Collection,
    readonly id: string,
  ) {
    super(`conflict writing ${collection}/${id}: the stored document changed`);
    this.name = "DocumentConflictError";
  }
}

/**
 * A write that waiting cannot fix: the browser's storage is full or blocked. Callers that retry a
 * failed write must not retry this one - it only delays the message that tells the analyst.
 */
export class PermanentStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentStoreError";
  }
}

/** Documents without their revisions, for callers that only read the catalog. */
export function documentsOf<T>(loaded: VersionedDoc<T>[] | null): T[] | null {
  return loaded ? loaded.map((entry) => entry.doc) : null;
}

/**
 * One read of a collection, used by the remote bridge so a large catalog never has to cross
 * the server-function boundary in a single serialized response.
 */
export interface StorePage<T> {
  items: VersionedDoc<T>[];
  /** One per item so a size-limited response can resume after the last item actually sent. */
  cursors?: StoreCursor[];
  /** Another page exists after this one. */
  hasMore: boolean;
}

export interface StoreCursor {
  createdAt: string;
  id: string;
}

export interface StorePageOptions {
  /** Count already sent, including when a cursor replaces the SQL offset. */
  offset: number;
  after?: StoreCursor;
  /** Maximum documents to return; the store may return fewer when the collection is capped. */
  limit: number;
}

/** Read side of a store: what a caller that only displays the catalogue needs. */
export interface DocumentReader {
  /** Returns null when the collection has never been initialised. */
  load<C extends Collection>(c: C): Promise<VersionedDoc<CollectionMap[C]>[] | null>;
  /**
   * One page of `load`, for transports with a response-size ceiling. Optional so the browser
   * store and server-local callers keep using the whole-collection read.
   */
  loadPage?<C extends Collection>(
    c: C,
    opts: StorePageOptions,
  ): Promise<StorePage<CollectionMap[C]> | null>;
  /**
   * What `load` would return, as ids and versions in the same order, for a caller that holds most of
   * the documents already. Null like `load`. Optional: a store that cannot version its rows has none.
   */
  loadVersions?(c: Collection): Promise<DocumentVersion[] | null>;
  /**
   * What `load` would return, reading only the documents that are not stored as they are in `held`
   * (by id, as an earlier load returned them); the rest come back as the same objects. Optional: a
   * caller without it loads the whole collection.
   */
  loadUpdated?<C extends Collection>(
    c: C,
    held: ReadonlyMap<string, VersionedDoc<CollectionMap[C]>>,
  ): Promise<VersionedDoc<CollectionMap[C]>[] | null>;
  /**
   * The stored documents among `ids`, wherever they sit in the collection's order.
   *
   * `load` returns a capped window (the newest dispatches), but posts older than the window are
   * still stored, still re-served by feeds, and still claimed for analysis. A caller that needs to
   * know whether an id exists, or needs the document behind a leased id, asks for it by id.
   * Optional: a store without it leaves the caller with the window it loaded.
   */
  loadByIds?<C extends Collection>(c: C, ids: string[]): Promise<VersionedDoc<CollectionMap[C]>[]>;
  loadById?<C extends Collection>(
    c: C,
    id: string,
  ): Promise<VersionedDoc<CollectionMap[C]> | undefined>;
}

/**
 * Write side of a store.
 *
 * A write is conditional on the revision it was read from. That is what stops two writers
 * holding whole-collection snapshots from replacing each other's documents: the second writer
 * gets `DocumentConflictError` and can reload and reapply its change instead of clobbering the
 * first. The revision is stored beside the document, never inside it, so domain documents stay
 * free of storage metadata.
 */
export interface DocumentWriter {
  /** Initialise an empty collection with seed data. */
  seed<C extends Collection>(c: C, items: CollectionMap[C][]): Promise<void>;
  /**
   * Write a whole document.
   *
   * `expectedRev` is the revision the caller read: `null` means the caller believes the
   * document does not exist yet and wants an insert-only write; a number means update-only.
   * Returns the revision of the stored copy after the write.
   *
   * Throws `DocumentConflictError` when the document was inserted, deleted or updated by
   * another writer since that read.
   */
  put<C extends Collection>(
    c: C,
    doc: CollectionMap[C],
    expectedRev: number | null,
    expectedDoc?: CollectionMap[C] | null,
  ): Promise<number>;
  /** With a snapshot, remove only the version that was copied to the retained document. */
  remove<C extends Collection>(
    c: C,
    id: string,
    expected?: VersionedDoc<CollectionMap[C]>,
  ): Promise<void>;
}

/** Exclusive leasing of pending documents, for the work queue. */
export interface QueueLeasing {
  /**
   * Atomically lease up to `limit` pending documents, oldest first, and return exactly those.
   * Anything not leased is left untouched.
   *
   * Exists because read-then-write cannot be made exclusive: two workers (the browser's
   * "Analyse queue" and the cron task) both read the same pending set before either writes,
   * so both would process the same document and produce duplicate candidates. Only storage
   * can serialise the claim. Documents leased by another worker are skipped unless the lease
   * has expired, which is what lets a crashed worker's documents become claimable again with
   * no cleanup job.
   *
   * Return null when the store cannot lease at all (missing migration, unsupported backend),
   * so the caller can fall back to plain reads. An empty array means "claimed nothing",
   * which is a real result and must not be confused with the fallback.
   */
  claim(
    c: Collection,
    opts: { limit: number; leaseMs: number; owner: string },
  ): Promise<string[] | null>;
  /** Clear leases held by `owner` - called on completion, failure, and startup recovery. */
  release(c: Collection, ids: string[], owner: string): Promise<void>;
}

/** Archive-truth counters for the intel feed header; the load window is a cache bound, not a count. */
export interface DispatchCounts {
  total: number;
  pending: number;
}

/** A store that can count the whole dispatch archive, not only the window it loads. */
export interface ArchiveCounter {
  archiveCounts(): Promise<DispatchCounts>;
}

/** The days `SourcePostCount.recent` looks back. */
export const RECENT_POST_DAYS = 30;

/** One source's posts of one status in the whole archive. `queued` of them wait as candidates. */
export interface SourcePostCount {
  sourceId: string;
  status: DispatchStatus;
  posts: number;
  queued: number;
  /** Those stored in the last RECENT_POST_DAYS days. */
  recent: number;
  /** When the newest of them was stored, ISO. */
  lastAt: string;
}

/** A store that can count the whole archive by source. */
export interface SourceYieldCounter {
  countPostsBySource(): Promise<SourcePostCount[]>;
}

/** How many posts of one source are filed under a system. */
export interface SystemPostCount {
  sourceId: string;
  sourceName: string;
  posts: number;
}

/** A store that can count the whole archive's posts about a system. */
export interface SystemPostCounter {
  /** Per source, posts filed under any of these entries; each post once. */
  countPostsAbout(droneIds: readonly string[]): Promise<SystemPostCount[]>;
}

/** One analysed post, as far as counting a past week needs it. */
export interface AnalysedPost {
  id: string;
  sourceName: string;
  droneIds: string[];
  publishedAt?: string;
  createdAt: string;
}

/** A store that can read analysed posts from before the newest few thousand the browser holds. */
export interface PastPostReader {
  /** Analysed posts collected since then. One published earlier can be among them. */
  analysedPostsSince(since: string): Promise<AnalysedPost[]>;
}

/** What came into the intake queue and left it on one UTC day. */
export interface QueueFlowDay {
  day: string;
  entered: number;
  /** Of those, the ones from a post collected more than a day earlier: it was read once more. */
  readAgain: number;
  /** Left by the system's own hand: into a known system, as a new one, or set aside. */
  merged: number;
  promoted: number;
  setAside: number;
}

/** A store that can date what the queue did, from the candidates and the ledger. */
export interface QueueFlowCounter {
  /** One row per UTC day, oldest first, the last one today. */
  queueFlow(days: number): Promise<QueueFlowDay[]>;
}

/** A store that can tell the pending candidates from the settled ones where they are stored. */
export interface QueueSource {
  /** Of the pending candidates and of those in `also` that are still stored, in `load`'s order. */
  queueVersions(also: readonly string[]): Promise<DocumentVersion[]>;
  /** The discarded ones the queue's rules read, those with a name or an age-out, cut to what they read. */
  discardedCandidates(): Promise<QueuedCandidate[]>;
}

/** The candidates as the Queue page reads them: the pending ones, and what the others add up to. */
export interface QueueReader {
  /**
   * The pending candidates, and those in `held` or `also` that have left the queue since, as they are
   * stored now. Those stay, so that an edit, its undo and a conflict still have their document.
   */
  queue(
    held: ReadonlyMap<string, VersionedDoc<Candidate>>,
    also?: readonly string[],
  ): Promise<VersionedDoc<Candidate>[]>;
  settledFacts(): Promise<SettledFacts>;
}

/** The confidences that route an extracted post, as the pipeline applies them. */
export interface ReadingThresholds {
  discard: number;
  escalate: number;
  merge: number;
  promote: number;
}

/** Where the stored readings (candidates) land against the thresholds. */
export interface ReadingCounts {
  total: number;
  /** Under the discard threshold. */
  discarded: number;
  /** Under the escalation threshold after the last reading. */
  escalated: number;
  /** Matched to a catalogued system, and of those, at or over the merge threshold. */
  matched: number;
  merged: number;
  /** Named, matched to nothing, and of those, at or over the promote threshold. */
  unmatched: number;
  promoted: number;
}

/** A store that can count its readings against the thresholds. */
export interface ReadingCounter {
  countReadings(at: ReadingThresholds): Promise<ReadingCounts>;
}

/** When a post was published and collected, as stored; see entities/dispatch/post-time.ts. */
export interface PostTimes {
  id: string;
  publishedAt: string | null;
  createdAt: string | null;
}

/** A store that can date any post of the archive, not only those in the window it loads. */
export interface PostDater {
  postTimes(ids: string[]): Promise<PostTimes[]>;
}

/**
 * Async document persistence — the only seam between repositories and storage.
 * Implementations: browser localStorage, remote server-function bridge, PostgreSQL.
 *
 * The three roles are separate interfaces so a caller depends on what it uses; leasing and
 * counting are optional capabilities, tested with `canLease` and `canCountArchive`.
 */
export interface DocumentStore
  extends
    DocumentReader,
    DocumentWriter,
    Partial<QueueLeasing>,
    Partial<ArchiveCounter>,
    Partial<SourceYieldCounter>,
    Partial<SystemPostCounter>,
    Partial<PastPostReader>,
    Partial<QueueFlowCounter>,
    Partial<QueueSource>,
    Partial<ReadingCounter>,
    Partial<PostDater> {
  /** Catalog move/undo or donor retirement. Check both snapshots in the same write. */
  readonly guardedDroneChange?:
    ((change: GuardedDroneChange) => Promise<number | null>) | undefined;
  /** Absent where only the whole collection can be read. */
  readonly queueReader?: QueueReader | undefined;
}

export interface GuardedDroneChange {
  current: VersionedDoc<Drone>;
  prerequisite: VersionedDoc<Drone>;
  /** Null retires the current document. */
  replacement: Drone | null;
}

export const canLease = (s: DocumentStore): s is DocumentStore & QueueLeasing =>
  typeof s.claim === "function" && typeof s.release === "function";

export const canCountArchive = (s: DocumentStore): s is DocumentStore & ArchiveCounter =>
  typeof s.archiveCounts === "function";

/** A server-side store: both server backends page and look up by id, which the transport relies on. */
export type ServerDocumentStore = DocumentStore &
  Required<Pick<DocumentReader, "loadPage" | "loadByIds">>;

/** Posts behind a link that are looked up at once. Its panel says which were not. */
export const MAX_LINK_POSTS = 20;
