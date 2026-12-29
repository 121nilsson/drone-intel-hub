import { useEffect, useState } from "react";
import { linkGraphIfBuilt, linkGraphOf } from "@/entities/link-graph/cached";
import type { LinkGraph } from "@/entities/link-graph/types";
import { useAttached, useDrones, useProcurementList } from "@/shared/infra/use-services";

/** How long the build may hold the page at a time. */
const SLICE_MS = 25;

/**
 * The link graph of what the store holds; undefined until the store has attached and the graph is
 * built. After a reload the last one is shown until the new one is done.
 */
export function useLinkGraph(): LinkGraph | undefined {
  const attached = useAttached();
  const drones = useDrones();
  const deals = useProcurementList();
  const [graph, setGraph] = useState(() =>
    attached ? linkGraphIfBuilt(drones, deals) : undefined,
  );
  useEffect(() => {
    if (!attached) return;
    const step = linkGraphOf(drones, deals);
    let wait: ReturnType<typeof setTimeout>;
    const work = () => {
      const built = step(SLICE_MS);
      if (built) setGraph(built);
      else wait = setTimeout(work);
    };
    wait = setTimeout(work);
    return () => clearTimeout(wait);
  }, [attached, drones, deals]);
  return attached ? graph : undefined;
}
