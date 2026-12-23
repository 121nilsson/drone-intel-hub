import { useEffect, useMemo, useState } from "react";
import type { Procurement } from "@/entities/procurement/types";
import { fetchPostTimes } from "@/shared/infra/storage/store.functions";

/**
 * When the reports of undated records were published, by post. A record stores its report's date
 * unless it was filed by a loop that did not carry it over, and the browser holds only the newest
 * posts, so the archive is asked. Empty until it answers and where the storage cannot say.
 */
export function useReportDates(records: readonly Procurement[]): Readonly<Record<string, string>> {
  const ids = useMemo(
    () =>
      [
        ...new Set(records.flatMap((p) => (!p.announcedAt && p.sourceId ? [p.sourceId] : []))),
      ].sort(),
    [records],
  );
  const wanted = ids.join("\n");
  const [dates, setDates] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => {
    if (!wanted) return;
    let stop = false;
    fetchPostTimes({ data: { ids: wanted.split("\n") } })
      .then((times) => {
        if (!stop && times) setDates(times);
      })
      .catch((e) => console.error("[procurement] report dates unavailable", e));
    return () => {
      stop = true;
    };
  }, [wanted]);
  return dates;
}
