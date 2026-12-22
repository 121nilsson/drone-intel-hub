import type { DispatchStatus, RawDispatch } from "@/entities/dispatch/types";
import type { SourcePostCount } from "@/shared/contracts/store";

export type SourceYield = {
  stored: number;
  waiting: number;
  analysed: number;
  queued: number;
  filtered: number;
  duplicates: number;
  failed: number;
};

const empty = (): SourceYield => ({
  stored: 0,
  waiting: 0,
  analysed: 0,
  queued: 0,
  filtered: 0,
  duplicates: 0,
  failed: 0,
});

const FIELD: Record<DispatchStatus, keyof SourceYield> = {
  processed: "analysed",
  irrelevant: "filtered",
  duplicate: "duplicates",
  failed: "failed",
  pending: "waiting",
};

/** The server's count of the whole archive, by source. */
export function yieldFromCounts(rows: readonly SourcePostCount[]): Map<string, SourceYield> {
  const bySource = new Map<string, SourceYield>();
  for (const r of rows) {
    const y = bySource.get(r.sourceId) ?? empty();
    y.stored += r.posts;
    y[FIELD[r.status]] += r.posts;
    y.queued += r.queued;
    bySource.set(r.sourceId, y);
  }
  return bySource;
}

/**
 * The same from the posts loaded in the browser, which are the newest few thousand and not the
 * archive: used only while, or where, the server gives no count. Computed once rather than per
 * source row, which would rescan every dispatch for each source on every render.
 */
export function yieldBySourceOf(dispatches: readonly RawDispatch[]): Map<string, SourceYield> {
  const bySource = new Map<string, SourceYield>();
  for (const d of dispatches) {
    const y = bySource.get(d.sourceId) ?? empty();
    y.stored++;
    y[FIELD[d.status]]++;
    if (d.outcome === "queued") y.queued++;
    bySource.set(d.sourceId, y);
  }
  return bySource;
}
