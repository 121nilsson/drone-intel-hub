import type { DispatchStatus } from "@/entities/dispatch/types";
import type { SourcePostCount } from "@/shared/contracts/store";
import type { DispatchFilter } from "./filters";

/** Posts per tab, over the whole archive or over one source of it. Pure. */
export function tabCounts(
  rows: Iterable<Pick<SourcePostCount, "sourceId" | "status" | "posts">>,
  sourceId: string,
): Record<DispatchFilter, number> {
  const out: Record<DispatchFilter, number> = {
    processed: 0,
    pending: 0,
    irrelevant: 0,
    duplicate: 0,
    failed: 0,
    all: 0,
  };
  for (const r of rows) {
    if (sourceId && r.sourceId !== sourceId) continue;
    out[r.status] += r.posts;
    out.all += r.posts;
  }
  return out;
}

/** The loaded posts as such rows, where no server counts the archive. */
export const loadedRows = (posts: readonly { sourceId: string; status: DispatchStatus }[]) =>
  posts.map(({ sourceId, status }) => ({ sourceId, status, posts: 1 }));
