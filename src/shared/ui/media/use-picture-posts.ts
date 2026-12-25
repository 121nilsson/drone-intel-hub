import { useEffect, useMemo, useState } from "react";
import type { PicturePost } from "@/entities/media/gallery";
import { MAX_RESEMBLING_IDS } from "@/shared/contracts/media-report";
import { fetchPicturePosts } from "@/shared/infra/media/media.functions";

export interface PicturePosts {
  posts: readonly PicturePost[];
  state: "loading" | "ready" | "failed";
}

const LOADING: PicturePosts = { posts: [], state: "loading" };

/**
 * The posts with pictures filed under these entries (one entry or a merge group), from the whole
 * archive: the browser's own list holds only the newest posts.
 */
export function usePicturePosts(droneIds: readonly string[]): PicturePosts {
  const key = useMemo(() => [...new Set(droneIds)].sort().join("\n"), [droneIds]);
  const [answer, setAnswer] = useState<PicturePosts & { key: string }>({ ...LOADING, key: "" });
  useEffect(() => {
    let live = true;
    const ids = key.split("\n").filter(Boolean);
    const asks: Promise<PicturePost[]>[] = [];
    for (let i = 0; i < ids.length; i += MAX_RESEMBLING_IDS)
      asks.push(fetchPicturePosts({ data: { droneIds: ids.slice(i, i + MAX_RESEMBLING_IDS) } }));
    Promise.all(asks)
      .then((lists) => {
        const posts = [...new Map(lists.flat().map((p) => [p.id, p])).values()];
        if (live) setAnswer({ key, posts, state: "ready" });
      })
      .catch(() => live && setAnswer({ key, posts: [], state: "failed" }));
    return () => {
      live = false;
    };
  }, [key]);
  // An answer about another system is not shown while this one's is on its way.
  return answer.key === key ? answer : LOADING;
}
