import { useEffect, useMemo, useState } from "react";
import type { MediaAsset } from "@/shared/contracts/media-report";
import { fetchResemblances } from "@/shared/infra/media/media.functions";

/**
 * The pictures a model says resemble these entries (one entry or a merge group). A failure leaves
 * the list empty: the section it feeds is an extra and never blocks the page.
 */
export function useResemblances(droneIds: readonly string[]): readonly MediaAsset[] {
  const key = useMemo(() => [...new Set(droneIds)].sort().join("\n"), [droneIds]);
  const [found, setFound] = useState<readonly MediaAsset[]>([]);
  useEffect(() => {
    let live = true;
    const ids = key.split("\n").filter(Boolean).slice(0, 20);
    if (ids.length === 0) return;
    fetchResemblances({ data: { droneIds: ids } })
      .then((a) => live && setFound(a))
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [key]);
  return found;
}
