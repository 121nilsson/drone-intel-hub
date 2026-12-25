import type { RawDispatch } from "@/entities/dispatch/types";
import { REPLY_LISTS, type ReplyList } from "@/entities/drone/reply-items";

export interface ReplyListRow {
  list: ReplyList;
  listed: number;
  dropped: number;
  /** Posts that lost at least one item of this list. */
  posts: number;
}

/** What the models listed in the posts read since `since`, and what the schema could not read. */
export function replyItemRows(
  dispatches: readonly Pick<RawDispatch, "analysis" | "processedAt">[],
  since: string,
): { posts: number; rows: ReplyListRow[]; quoteMissing: number } {
  const rows = REPLY_LISTS.map((list) => ({ list, listed: 0, dropped: 0, posts: 0 }));
  let posts = 0;
  let quoteMissing = 0;
  for (const d of dispatches) {
    const items = d.analysis?.replyItems;
    if (!items || (d.processedAt ?? "") < since) continue;
    posts++;
    quoteMissing += d.analysis?.droppedObservations ?? 0;
    for (const row of rows) {
      const n = items[row.list];
      if (!n) continue;
      row.listed += n.listed;
      row.dropped += n.dropped;
      if (n.dropped) row.posts++;
    }
  }
  return { posts, rows, quoteMissing };
}
