import { useCallback, useEffect, useState } from "react";
import { MAX_LINK_POSTS } from "@/shared/contracts/store";
import { fetchLinkPosts, type LinkPost } from "./storage/store.functions";

export type StoredPost =
  | { state: "loading" }
  | { state: "present"; post: LinkPost }
  | { state: "missing" }
  /** The lookup failed, or this storage cannot look a post up. */
  | { state: "error" };

/**
 * Posts by id from the whole archive, looked up when something that rests on them is opened. A page
 * holds only the newest posts (`useDispatches`), so a post missing there is not one that is gone:
 * only `missing` says that. Nothing shown waits for an answer, and an answer changes no data.
 */
export function useStoredPosts(ids: readonly string[]): {
  /** Undefined: the post was not asked for, or is past the most that are looked up at once. */
  of: (id: string) => StoredPost | undefined;
  retry: () => void;
} {
  const asked = [...new Set(ids)].slice(0, MAX_LINK_POSTS);
  const key = JSON.stringify(asked);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; posts: Map<string, LinkPost> | undefined }>();
  useEffect(() => {
    const wanted = JSON.parse(key) as string[];
    if (!wanted.length) return;
    let stop = false;
    const settle = (posts: LinkPost[] | null) => {
      if (!stop)
        setAnswer({ key, posts: posts ? new Map(posts.map((p) => [p.id, p])) : undefined });
    };
    fetchLinkPosts({ data: { ids: wanted } })
      .then(settle)
      .catch((e: unknown) => {
        console.error("[posts] stored posts unavailable", e);
        settle(null);
      });
    return () => {
      stop = true;
    };
  }, [key, attempt]);
  const retry = useCallback(() => {
    setAnswer(undefined);
    setAttempt((n) => n + 1);
  }, []);
  const of = (id: string): StoredPost | undefined => {
    if (!asked.includes(id)) return undefined;
    // An answer for what was opened before is not one for this.
    if (answer?.key !== key) return { state: "loading" };
    if (!answer.posts) return { state: "error" };
    const post = answer.posts.get(id);
    return post ? { state: "present", post } : { state: "missing" };
  };
  return { of, retry };
}
