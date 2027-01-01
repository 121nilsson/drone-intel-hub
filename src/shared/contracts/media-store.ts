import type { PicturePost } from "@/entities/media/gallery";
import type { FilterMistakes, ImagePage, ImageQuery } from "./image-library";
import type {
  ImageMime,
  ImageReading,
  ImageVerdict,
  ImageVerdictValue,
  MediaAsset,
} from "@/entities/media/types";

/**
 * Where image bytes live, and what is recorded about them. Two ports: the bytes (`MediaStore`, a
 * folder on the server's disk, chosen once in shared/infra/media/select.server.ts) and the records
 * (`MediaRepo`, a table, wired in server-services). A deployment without the folder or without a
 * database gets the null adapter of that port, and every caller says so instead of pretending.
 */

export type MediaVariant = "original" | "thumb";

export interface MediaStore {
  /** False for the null adapter: nothing is stored and nothing is served. */
  readonly available: boolean;
  /** Why not, in a few words, for the Operations page and the task run. Set when unavailable. */
  readonly unavailable?: string;
  /** The folder, for the Operations page. Never sent to a browser outside that page. */
  readonly location?: string;
  /** Writes the bytes under the asset id. Atomic: a reader never sees half a file. */
  put(id: string, variant: MediaVariant, bytes: Uint8Array): Promise<void>;
  /** The bytes, or null when this asset or variant is not stored. */
  get(id: string, variant: MediaVariant): Promise<Uint8Array | null>;
  /** Deletes every variant of the asset. Not an error when nothing is there. */
  remove(id: string): Promise<void>;
  /** The asset ids on disk, for the sweep. */
  list(): Promise<string[]>;
}

/** Stored bytes per day, for the Operations page. */
export interface MediaDayRow {
  day: string;
  files: number;
  bytes: number;
}

export interface MediaStats {
  files: number;
  bytes: number;
  /** Assets an analyst removed (tombstones). */
  removed: number;
  /** Assets a model has read, and assets still waiting. */
  read: number;
  unread: number;
  byDay: MediaDayRow[];
}

/** Two stored pictures compared by content (entities/media/crop-match.ts), `a` < `b`. */
export interface ComparedPair {
  a: string;
  b: string;
  same: boolean;
  score: number;
  detail: number;
  cover: number;
}

export interface MediaRepo {
  get(id: string): Promise<MediaAsset | null>;
  getMany(ids: readonly string[]): Promise<MediaAsset[]>;
  /** Inserts the record of newly stored bytes. An existing id is left as it is (first seen wins). */
  insert(asset: MediaAsset): Promise<void>;
  /** Marks the bytes as deleted. An analyst's removal is kept for good; a sweep's may be undone by a new store. */
  markRemoved(
    id: string,
    by: "analyst" | "sweep",
    at: string,
    /** Whether the same photograph in other bytes is refused from now on too. */
    refuseCopies?: boolean,
  ): Promise<void>;
  /**
   * Perceptual hashes of the images an analyst removed. A removal is of the picture, not of one
   * file: the same photo re-encoded has other bytes and another id, and is refused by its hash.
   */
  removedPhotos(): Promise<string[]>;
  /** A swept asset whose bytes were stored again. */
  restore(asset: MediaAsset): Promise<void>;
  /** Stored today (UTC) and in all, for the budgets. */
  storedBytes(): Promise<{ today: number; total: number }>;
  stats(days: number): Promise<MediaStats>;
  /**
   * Assets no post refers to any more, stored before `before`, bytes still present. The reference
   * is read from the posts themselves (`media[].asset`), so there is no counter to drift.
   */
  orphans(before: string, limit: number): Promise<string[]>;
  /**
   * Stored assets of these formats with no perceptual hash and at most `maxPixels`, newest first:
   * files kept before the app could decode their format, which the sweep hashes from the bytes it
   * already holds. A larger file is never decoded, so asking for it would only take a place.
   */
  unhashed(mimes: readonly ImageMime[], maxPixels: number, limit: number): Promise<MediaAsset[]>;
  /** Records a hash computed after the bytes were stored, and whether a thumbnail now exists. */
  setFingerprint(id: string, phash: string, thumb: boolean): Promise<void>;
  /** Stored assets no model has read, fewer than two failed attempts, newest first. */
  unread(limit: number): Promise<MediaAsset[]>;
  setReading(id: string, reading: ImageReading): Promise<void>;
  /** Counts a failed reading, so an image no model can read is not asked for ever. */
  noteReadFailure(id: string): Promise<void>;
  /**
   * Every post that carries a stored picture, newest first, filed under one of these entries when
   * they are given. Reads the whole archive, not the newest posts `DocumentStore.load` returns.
   * `text` is only the opening of the post, enough for its headline.
   */
  postsWithPictures(droneIds?: readonly string[]): Promise<PicturePost[]>;
  /** The pairs with one of these assets in them that this version of the method has compared. */
  comparedPairs(ids: readonly string[], version: string): Promise<{ a: string; b: string }[]>;
  /**
   * Records comparisons. A pair compared before by another version is replaced, except one the
   * owner rejected, which stays rejected.
   */
  savePairs(pairs: readonly ComparedPair[], version: string, run: string): Promise<void>;
  /** For each of these assets, the assets that are the same photograph and not rejected. */
  copiesOf(ids: readonly string[]): Promise<Map<string, string[]>>;
  /** The owner's undo of one run: its matches are never called one photograph again. How many. */
  rejectPairs(run: string, at: string): Promise<number>;
  /** Assets whose reading names a resemblance that is not withdrawn, newest reading first. */
  withResemblance(limit: number): Promise<MediaAsset[]>;
  /** Stored assets whose reading resembles this entry and is not withdrawn, newest reading first. */
  resembling(droneId: string, limit: number): Promise<MediaAsset[]>;
  /**
   * Sets an analyst's thumb on the picture for one entry, or clears it (`null`). Returns the
   * thumbs the picture holds afterwards, or null when there is no such record.
   */
  setVerdict(
    id: string,
    droneId: string,
    verdict: ImageVerdictValue | null,
    at: string,
  ): Promise<Record<string, ImageVerdict> | null>;
  /**
   * One page of the Images page. `acting` is the people filter's version in force with its
   * threshold, or null: then no picture counts as set aside by it. `mistakes` are the pictures that
   * version is wrong about, in the order to show them; without it those two views are empty.
   */
  library(
    query: ImageQuery,
    size: number,
    acting: { version: number; threshold: number } | null,
    mistakes?: FilterMistakes | null,
    /** The version of the junk filter in force, or none: then no picture counts as set aside by it. */
    junkVersion?: number | null,
  ): Promise<ImagePage>;
  /**
   * Stored pictures with a thumb up for one of these entries (every entry when none is given), each
   * with the post it was first stored from, when that post is still kept.
   */
  linked(
    droneIds?: readonly string[],
  ): Promise<{ asset: MediaAsset; droneIds: string[]; post: FirstPost | null }[]>;
}

/** The post a picture was first stored from. `text` is its opening. */
export type FirstPost = Omit<PicturePost, "media">;
