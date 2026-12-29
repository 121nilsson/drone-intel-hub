import { useCallback, useEffect, useState } from "react";
import { MAX_LINK_POSTS } from "@/shared/contracts/store";
import { fetchLinkPosts, type LinkPost } from "@/shared/infra/storage/store.functions";

export type PostState =
  | { state: "loading" }
  | { state: "present"; post: LinkPost }
  | { state: "missing" }
  /** The lookup failed, or this storage cannot look a post up. */
  | { state: "error" };

/**
 * The posts behind a link, looked up when it is opened. Nothing of the link waits for them: the
 * quote is stored on it, and an answer never changes the graph.
 */
export function useLinkPosts(ids: readonly string[]): {
  /** Undefined: more posts are behind the link than are looked up, and this is one of the rest. */
  of: (id: string) => PostState | undefined;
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
        console.error("[links] posts unavailable", e);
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
  const of = (id: string): PostState | undefined => {
    if (!asked.includes(id)) return undefined;
    // An answer for the link opened before is not one for this link.
    if (answer?.key !== key) return { state: "loading" };
    if (!answer.posts) return { state: "error" };
    const post = answer.posts.get(id);
    return post ? { state: "present", post } : { state: "missing" };
  };
  return { of, retry };
}
