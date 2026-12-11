import type { EchoPost } from "@/entities/source/echo-network";

/**
 * The archive read the echo networks (entities/source/echo-network.ts) are counted from: every
 * stored post of a window, with its status, the post it duplicates, its content hash and enough of
 * its text to read an attribution. Counts over the whole dispatches table, not the cached window.
 */
export interface OutletCollection {
  outlet: string;
  /** Posts of this outlet the gap-collection loop fetched. */
  gap: number;
  /** Posts of it that came by any other path (a monitored source's feed, a paste). */
  other: number;
}

export interface EchoRepo {
  /**
   * Every outlet with at least one gap-collected post, with how many of its posts came by each
   * path, over the whole archive (not a window): an outlet is gap-only when `other` is 0.
   */
  outletCollection(): Promise<OutletCollection[]>;
  /** The posts stored since `sinceIso`, newest first, at most `limit`. */
  echoPosts(sinceIso: string, limit: number): Promise<EchoPost[]>;
}
