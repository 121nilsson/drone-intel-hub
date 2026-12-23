import type { DispatchStatus, RawDispatch } from "@/entities/dispatch/types";
import { RECENT_POST_DAYS, type SourcePostCount } from "@/shared/contracts/store";

export type SourceYield = {
  stored: number;
  waiting: number;
  analysed: number;
  queued: number;
  filtered: number;
  duplicates: number;
  failed: number;
  /** Stored in the last RECENT_POST_DAYS days. */
  recent: number;
  /** When its newest post was stored, ISO. */
  lastAt?: string;
};

export const NO_POSTS: SourceYield = {
  stored: 0,
  waiting: 0,
  analysed: 0,
  queued: 0,
  filtered: 0,
  duplicates: 0,
  failed: 0,
  recent: 0,
};

const FIELD = {
  processed: "analysed",
  irrelevant: "filtered",
  duplicate: "duplicates",
  failed: "failed",
  pending: "waiting",
} as const satisfies Record<DispatchStatus, keyof SourceYield>;

const DAY = 86_400_000;
const recentFrom = (now: number) => now - RECENT_POST_DAYS * DAY;

function add(
  bySource: Map<string, SourceYield>,
  r: Omit<SourcePostCount, "lastAt"> & { lastAt?: string | undefined },
) {
  const y = bySource.get(r.sourceId) ?? { ...NO_POSTS };
  y.stored += r.posts;
  y[FIELD[r.status]] += r.posts;
  y.queued += r.queued;
  y.recent += r.recent;
  if (r.lastAt && (!y.lastAt || r.lastAt > y.lastAt)) y.lastAt = r.lastAt;
  bySource.set(r.sourceId, y);
}

/** The server's count of the whole archive, by source. */
export function yieldFromCounts(rows: readonly SourcePostCount[]): Map<string, SourceYield> {
  const bySource = new Map<string, SourceYield>();
  for (const r of rows) add(bySource, r);
  return bySource;
}

/**
 * The same from the posts loaded in the browser, which are the newest few thousand and not the
 * archive: used only where the server gives no count. Computed once rather than per source row,
 * which would rescan every dispatch for each source on every render.
 */
export function yieldBySourceOf(
  dispatches: readonly RawDispatch[],
  now = Date.now(),
): Map<string, SourceYield> {
  const bySource = new Map<string, SourceYield>();
  for (const d of dispatches)
    add(bySource, {
      sourceId: d.sourceId,
      status: d.status,
      posts: 1,
      queued: d.outcome === "queued" ? 1 : 0,
      recent: Date.parse(d.createdAt) > recentFrom(now) ? 1 : 0,
      lastAt: d.createdAt,
    });
  return bySource;
}

/** What the page's post counts rest on. */
export interface Counts {
  /** "archive": every stored post. "loaded": only those in the browser. */
  basis: "archive" | "loaded";
  bySource: ReadonlyMap<string, SourceYield>;
  /** They cover the last RECENT_POST_DAYS days whole, so a source without a post there has none. */
  coversRecent: boolean;
}

/** The counts from the posts in the browser, where the server has none to give. */
export function loadedCounts(dispatches: readonly RawDispatch[], now = Date.now()): Counts {
  return {
    basis: "loaded",
    bySource: yieldBySourceOf(dispatches, now),
    coversRecent: dispatches.some((d) => Date.parse(d.createdAt) <= recentFrom(now)),
  };
}

export const postsPerWeek = (y: SourceYield): number => (y.recent / RECENT_POST_DAYS) * 7;

/**
 * How many of a source's posts passed the relevance filter, of those it decided on. A repeat of a
 * stored story and a post still waiting were never put to it.
 */
export const relevantOf = (y: SourceYield): { relevant: number; decided: number } => ({
  relevant: y.analysed,
  decided: y.analysed + y.filtered,
});
