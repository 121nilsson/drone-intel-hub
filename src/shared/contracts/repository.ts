import type { Role } from "@/entities/drone/role-class";
import type { MonitoredSource } from "@/entities/source/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Candidate, Domain, Drone } from "@/entities/drone/types";
import type { Procurement } from "@/entities/procurement/types";
import type { GuardedDroneChange, VersionedDoc } from "./store";

/** Contract, grant and production-deal records, kept apart from drone specs. */
export interface ProcurementRepository {
  list(): Procurement[];
  add(p: Procurement): void;
  /** Replace a stored record; `replay` reapplies the edit to the stored copy on a conflict. */
  update(p: Procurement, replay?: (fresh: Procurement) => Procurement): void;
}

export interface CatalogFacets {
  domains?: Domain[];
  origin?: string[];
  operators?: string[];
  /** `organizationKey` of the manufacturer. */
  makers?: string[];
  /** Matched by `rfBandKey`: spellings that differ only in case or separators are one band. */
  bands?: string[];
  /** Raw propulsion text. Still read from a URL; the catalog page no longer offers it as a group. */
  propulsion?: string[];
  ieeeBands?: string[];
  natoBands?: string[];
  /** A family id, or "none" for an entry whose propulsion maps onto no family. */
  propulsionIds?: string[];
  installationIds?: string[];
  protocols?: string[];
  /** unmanned, counter_uas, other, or none (no scope known yet). */
  scope?: ("unmanned" | "counter_uas" | "other" | "none")[];
  fiberOnly?: boolean;
  /** What the reports call the system (role-class.ts), or "none" when no report says. */
  roles?: (Role | "none")[];
  /** Bounds on figures, as `formatFigureFilter` writes them; every one must hold. */
  figures?: string[];
  /** With `figures`: an unconfirmed figure does not count. */
  confirmedFigures?: boolean;
}

/** Persistence contract — swap localStorage for any DB without touching features. */
export interface DroneRepository {
  list(): Drone[];
  get(id: string): Drone | undefined;
  /**
   * Apply a whole-document edit. `replay` receives the stored copy when another writer wins
   * the race and must return the same edit applied to that copy; without it a conflict reloads
   * rather than overwriting the other writer.
   */
  upsert(drone: Drone, replay?: (fresh: Drone) => Drone): void;
  remove(id: string): void;
  search(query: string, facets?: CatalogFacets): Drone[];
  /** Add seed entries the catalog lacks (the catalog page's "Load missing"); retired ids are excluded. */
  addMissingDefaults?(): number;
  /** Analyst operations that must observe the result of a store write before acting on it. */
  confirmed?: ConfirmedDroneEdits;
}

export interface ConfirmedDroneEdits {
  read(id: string): Promise<VersionedDoc<Drone> | undefined>;
  edit(id: string, apply: (fresh: Drone) => Drone): Promise<Drone>;
  /**
   * The same edit on many stored entries, shown at once and saved one by one as `upsert` with a
   * replay saves them. Every subscriber reads the whole catalogue again when told of a change, so
   * they are told once when the edits are made and once when the store has answered them all, which
   * is when this resolves. An entry that could not be saved does not reject: it is reported as a
   * storage problem, and `read` says what the store has.
   */
  editAll(ids: readonly string[], apply: (fresh: Drone) => Drone): Promise<void>;
  create(drone: Drone): Promise<Drone>;
  readonly guarded?: ((change: GuardedDroneChange) => Promise<void>) | undefined;
}

export interface CandidateRepository {
  list(): Candidate[];
  add(c: Candidate): void;
  update(id: string, patch: Partial<Candidate>): void;
  remove(id: string): void;
  editConfirmed?(id: string, apply: (fresh: Candidate) => Candidate): Promise<Candidate>;
}

export interface Subscribable {
  subscribe(fn: () => void): () => void;
}

export interface SourceRepository {
  list(): MonitoredSource[];
  add(s: MonitoredSource): void;
  update(id: string, patch: Partial<MonitoredSource>): void;
  remove(id: string): void;
  addMissingDefaults?(): number;
}

/** Raw dispatch archive + processing queue. */
export interface DispatchRepository {
  list(): RawDispatch[];
  has(id: string): boolean;
  /** Returns false when the dispatch already exists (dedupe). */
  add(d: RawDispatch): boolean;
  /**
   * Make `has` and `add` aware of stored dispatches with these ids, including ones older than
   * the cache window. Call before adding a batch of re-served posts. Optional, like `claim`.
   */
  preload?(ids: string[]): Promise<void>;
  update(id: string, patch: Partial<RawDispatch>): void;
  /** Oldest pending first. */
  pending(limit: number): RawDispatch[];
  /**
   * Lease up to `limit` pending dispatches for exclusive processing. Returns null when the
   * backing store cannot lease, so callers can fall back to `pending()`. See DocumentStore.claim.
   */
  claim?(limit: number, leaseMs: number, owner: string): Promise<string[] | null>;
  /** Release leases held by `owner`. */
  release?(ids: string[], owner: string): Promise<void>;
  /**
   * Id of the already-stored dispatch this text is a copy of, or null. The fingerprint finds the
   * posts to compare it with; the texts decide (entities/dispatch/copy.ts). Suppresses the
   * copies of one story that reach the pipeline from several sources at once: they cost an
   * extraction each and would each be recorded as a separate claim source in consensus().
   *
   * Optional, so a store or test double without dedupe support simply never suppresses one.
   */
  duplicateOf?(fingerprint: string, text: string): string | null;
  /**
   * Id of the already-stored dispatch carrying this exact article URL, or null.
   *
   * The deterministic companion to `duplicateOf`. A site-wide feed and its category feed, or an
   * index page and the article's permalink, republish one article under different `sourceId`s, so
   * the `${sourceId}|${externalId}` key does not collide and both copies are analysed. Text
   * similarity catches that only when the copies happen to read alike - and a feed serving a
   * teaser next to one serving the full body guarantees they do not. URL identity is exact.
   *
   * Optional, like `duplicateOf`, so a store or test double without it simply never suppresses one.
   * Implementations must ignore the document being added (pass its id as `excludeId`), since the
   * caller has usually already inserted it, and must resolve a duplicate stub to its canonical post.
   */
  duplicateOfUrl?(url: string | undefined, excludeId?: string): string | null;
}
