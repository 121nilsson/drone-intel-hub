import type { Eyes } from "@/entities/media/junk-filter";
import type { KindCheck, MediaAsset } from "@/entities/media/types";
import type { FilterVersionStore } from "./people-filter-repo";

/** An answer to write, and the one it was worked out from. */
export interface KindAnswer {
  id: string;
  before: KindCheck | undefined;
  kindCheck: KindCheck;
}

/** Where the kind check keeps its versions and its answers. */
export interface KindCheckRepo extends FilterVersionStore {
  /** Every one of these models' numbers, in that order, of the pictures that have them all. */
  vectors(ids: readonly string[], eyes: Eyes): Promise<Map<string, Float32Array[]>>;
  /**
   * Writes answers of the version that acts, each only where the stored one is still the one it was
   * worked out from: an undo that came in between stays. How many.
   */
  setAnswers(rows: readonly KindAnswer[]): Promise<number>;
  /** The owner's undo of one run: back on the pages that run took them off, for good. How many pictures. */
  release(run: string, at: string): Promise<number>;
  /** Pictures that are or were set aside on a page, for what was said of them since. */
  setAside(): Promise<Pick<MediaAsset, "id" | "reading" | "mark" | "verdicts" | "kindCheck">[]>;
}
