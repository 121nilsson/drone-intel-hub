import { useEffect, useState } from "react";
import type { Drone } from "@/entities/drone/types";
import type { SystemPostCount } from "@/shared/contracts/store";
import { fetchPostsAbout } from "@/shared/infra/storage/store.functions";

export type ArchiveReports =
  | { state: "counting" }
  | { state: "counted"; counts: SystemPostCount[] }
  | { state: "unavailable" };

/**
 * Posts about a system per source over the whole archive. "unavailable" where the storage cannot
 * count them or the count failed: the caller then shows the loaded posts and says so.
 */
export function useArchiveReports(drone: Pick<Drone, "id" | "viewOf">): ArchiveReports {
  const key = JSON.stringify([...new Set([drone.id, ...(drone.viewOf ?? [])])]);
  const [answer, setAnswer] = useState<{ key: string; reports: ArchiveReports }>();
  useEffect(() => {
    let stop = false;
    const settle = (reports: ArchiveReports) => {
      if (!stop) setAnswer({ key, reports });
    };
    fetchPostsAbout({ data: { ids: JSON.parse(key) as string[] } })
      .then((counts) => settle(counts ? { state: "counted", counts } : { state: "unavailable" }))
      .catch((e) => {
        console.error("[dossier] archive counts unavailable", e);
        settle({ state: "unavailable" });
      });
    return () => {
      stop = true;
    };
  }, [key]);
  // An answer for the entry shown before is not one for this entry.
  return answer?.key === key ? answer.reports : { state: "counting" };
}
