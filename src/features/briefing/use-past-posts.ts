import { useEffect, useState } from "react";
import type { AnalysedPost } from "@/shared/contracts/store";
import { fetchAnalysedPosts } from "@/shared/infra/storage/store.functions";

/** The analysed posts of the last two weeks, or why there are none to compare with. */
export type PastPosts =
  { status: "loading" } | { status: "absent" } | { status: "ok"; posts: readonly AnalysedPost[] };

/**
 * Read from the server: the browser holds the newest few thousand posts, which is about eleven
 * days. Absent where the storage cannot answer or the read failed; the page then makes no
 * comparison and says so.
 */
export function usePastPosts(since: number): PastPosts {
  const [read, setRead] = useState<PastPosts>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetchAnalysedPosts({ data: { since: new Date(since).toISOString() } })
      .then((posts) => {
        if (live) setRead(posts ? { status: "ok", posts } : { status: "absent" });
      })
      .catch((e) => {
        console.error("[briefing] last week's posts could not be read", e);
        if (live) setRead({ status: "absent" });
      });
    return () => {
      live = false;
    };
  }, [since]);
  return read;
}
