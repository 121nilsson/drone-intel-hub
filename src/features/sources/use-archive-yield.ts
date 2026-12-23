import { useEffect, useState } from "react";
import { fetchPostsBySource } from "@/shared/infra/storage/store.functions";
import { yieldFromCounts, type Counts } from "./sources-yield";

const REFRESH_MS = 60_000;

/** "none": the storage cannot count, or the count failed; the page then says what it shows. */
type ArchiveCount = Counts | "loading" | "none" | "failed";

/**
 * What each source gave over the whole archive. A count that fails keeps the last answer. Counted
 * again when `busy` changes, since a sync that ends adds posts.
 */
export function useArchiveYield(busy: string | null): ArchiveCount {
  const [count, setCount] = useState<ArchiveCount>("loading");
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetchPostsBySource()
        .then((rows) => {
          if (stop) return;
          setCount(
            rows
              ? { basis: "archive", bySource: yieldFromCounts(rows), coversRecent: true }
              : "none",
          );
        })
        .catch((e) => {
          console.error("[sources] archive counts unavailable", e);
          if (!stop) setCount((last) => (last === "loading" ? "failed" : last));
        });
    void load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [busy]);
  return count;
}
