import type { Eyes } from "@/entities/media/junk-filter";
import type { JunkScreen, MediaAsset } from "@/entities/media/types";
import type { FilterVersionStore } from "./people-filter-repo";

/** Where the junk filter keeps its versions and its answers. The pictures' numbers are in the people filter's repository. */

export type JunkRow = Pick<
  MediaAsset,
  "id" | "phash" | "storedAt" | "reading" | "mark" | "verdicts" | "junk"
> & {
  /** The numbers of each image model asked for, in that order. */
  vectors: Float32Array[];
};

export interface JunkFilterRepo extends FilterVersionStore {
  /** Pictures an analyst has spoken about, and has given every one of these models' numbers. */
  said(eyes: Eyes): Promise<JunkRow[]>;
  /** How many an analyst has spoken about, how many of those lack a number, and how many are newer than `since`. */
  answers(eyes: Eyes, since: string): Promise<{ all: number; unseen: number; fresh: number }>;
  /** Stored pictures the filter may judge (`isOpenToJunk`) that this version has not answered for. */
  open(eyes: Eyes, version: number): Promise<JunkRow[]>;
  /** Writes answers of the version that acts, only where no analyst has spoken since. How many. */
  setAnswers(rows: readonly { id: string; junk: JunkScreen }[]): Promise<number>;
  /**
   * The owner's undo of one run: what it set aside is brought back and stays, also one that carries a
   * mark now and may lose it. How many.
   */
  release(run: string, at: string): Promise<number>;
  /** Pictures a version has set aside, for what was said of them since. */
  setAside(): Promise<Pick<MediaAsset, "id" | "reading" | "mark" | "verdicts" | "junk">[]>;
}
