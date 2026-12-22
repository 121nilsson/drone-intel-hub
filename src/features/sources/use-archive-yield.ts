import { useEffect, useState } from "react";
import { fetchPostsBySource } from "@/shared/infra/storage/store.functions";
import { yieldFromCounts, type SourceYield } from "./sources-yield";

const REFRESH_MS = 60_000;

/**
 * What each source gave over the whole archive. Null until the server has answered, and where the
 * storage cannot count: the caller then shows the loaded posts and says so. A count that fails
 * keeps the last answer. Counted again when `busy` changes, since a sync that ends adds posts.
 */
export function useArchiveYield(busy: string | null): ReadonlyMap<string, SourceYield> | null {
  const [counts, setCounts] = useState<ReadonlyMap<string, SourceYield> | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetchPostsBySource()
        .then((rows) => {
          if (!stop && rows) setCounts(yieldFromCounts(rows));
        })
        .catch((e) => console.error("[sources] archive counts unavailable", e));
    void load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [busy]);
  return counts;
}
