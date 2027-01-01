import type { HeldOutResult, PeopleClassifier } from "@/entities/media/people-filter";
import type { ImageMark, MediaAsset, PeopleScreen } from "@/entities/media/types";

/** Where the people filter keeps its versions, the numbers behind a picture and what a run cost. */

/** "acting": in use. "refused": trained and not good enough. "stopped": by its own mistakes. */
export type FilterVersionState = "acting" | "replaced" | "refused" | "stopped" | "taken_back";

export interface FilterVersion {
  version: number;
  createdAt: string;
  model: string;
  learned: { people: number; others: number; byAnalyst: number };
  heldOut: HeldOutResult;
  state: FilterVersionState;
  stateAt: string;
  /** The version that acted when this one was put to use: the one an undo puts back. */
  replaces: number | null;
  reason: string;
}
export type FilterVersionWithWeights = FilterVersion & { classifier: PeopleClassifier };

export interface FilterRun {
  run: string;
  at: string;
  pictures: number;
  failed: number;
  setAside: number;
  /** Pictures still without numbers when the run ended. */
  waiting: number;
  loadMs: number;
  /** Per picture, the model alone; null when none was done. */
  medianMs: number | null;
  p95Ms: number | null;
  /** Processor time of the model's process, loading included, and the run's length on the clock. */
  cpuMs: number;
  wallMs: number;
  memory: number;
  /** The share of one processor core the run was allowed. */
  cpuPercent: number;
}

/** A picture whose answer may be known, with its numbers. */
export type VectorRow = Pick<
  MediaAsset,
  "id" | "phash" | "storedAt" | "reading" | "mark" | "verdicts" | "screen"
> & { vector: Float32Array };

export interface PictureRecord {
  id: string;
  phash?: string;
  storedAt: string;
  removed: boolean;
}

/** The versions of one picture filter: this one's, or the junk filter's. */
export interface FilterVersionStore {
  /** Newest first, without the weights. */
  versions(limit: number): Promise<FilterVersion[]>;
  version(version: number): Promise<FilterVersionWithWeights | null>;
  acting(): Promise<FilterVersionWithWeights | null>;
  /** The version most recently stopped or taken out of use: with none acting, the one to beat. */
  lastOut(): Promise<FilterVersionWithWeights | null>;
  /** Stores a version. Stored as acting, it replaces the acting one in the same transaction. */
  addVersion(
    v: Pick<FilterVersion, "model" | "learned" | "heldOut" | "reason"> & {
      classifier: PeopleClassifier;
      state: "acting" | "refused";
    },
  ): Promise<number>;
  /** Deletes a version nothing has been done with yet. */
  forget(version: number): Promise<void>;
  /** Puts a version that acted before in use again; the acting one is replaced. False if it cannot. */
  reinstate(version: number, reason: string): Promise<boolean>;
  /**
   * Takes the acting version out of use. `next` acts instead, in the same transaction; without it
   * nothing is set aside. False when this version is not the acting one.
   */
  retire(
    version: number,
    state: "stopped" | "taken_back",
    reason: string,
    next?: number,
  ): Promise<boolean>;
}

export interface PeopleFilterRepo extends FilterVersionStore {
  /**
   * Stored pictures without numbers from this model and fewer than two failed attempts: first those
   * nobody has said anything about, then the ones the filter learns from, each newest first.
   */
  withoutVector(model: string, limit: number): Promise<{ id: string; storedAt: string }[]>;
  /** How many of them there are: `open` have no reading and no mark. */
  waiting(model: string): Promise<{ open: number; known: number; oldestOpen: string | null }>;
  saveVector(id: string, model: string, vector: Float32Array): Promise<void>;
  noteVectorFailure(id: string, model: string): Promise<void>;
  /** Pictures a reader or an analyst has said something about, and their numbers. */
  known(model: string): Promise<VectorRow[]>;
  /** The same pictures without the numbers and without what a reader copied out of them. */
  answers(model: string): Promise<Omit<VectorRow, "vector" | "phash" | "storedAt">[]>;
  /** Stored pictures nobody has said anything about that this version has not answered for. */
  open(model: string, version: number): Promise<VectorRow[]>;
  /**
   * Writes answers of the version that acts, only on pictures nobody has said anything about. An
   * owner's "bring it back" that came in between stays. How many were written.
   */
  setScreens(rows: readonly { id: string; screen: PeopleScreen }[]): Promise<number>;
  /** The owner's undo of one run: what it set aside is brought back and stays. How many. */
  release(run: string, at: string): Promise<number>;
  /** Pictures this version answered for that have a reading since. */
  answeredFor(
    version: number,
  ): Promise<Pick<MediaAsset, "id" | "reading" | "mark" | "verdicts" | "screen">[]>;
  /** Flagged pictures an analyst brought back as a system before a reader had read them. */
  broughtBack(): Promise<number>;
  saveRun(run: FilterRun): Promise<void>;
  runs(limit: number): Promise<FilterRun[]>;
  /** Sets or clears an analyst's mark on these pictures. */
  setMark(ids: readonly string[], mark: ImageMark | null): Promise<void>;
  /** Every picture there is a record of, removed ones too: copies of a photograph are found here. */
  records(): Promise<PictureRecord[]>;
}
