import { useMemo } from "react";
import { useDrones, useDispatches, useSystemNames } from "@/shared/infra/use-services";
import { computeRelatedIntel } from "./intel-graph.service";
import type { RelatedIntel, GraphEdgeType } from "./intel-graph.contracts";

interface UseRelatedIntelOptions {
  /** Filter to specific edge types */
  types?: GraphEdgeType[];
  /** Maximum number of edges to return */
  limit?: number;
  /** Whether to enable the computation (default: true) */
  enabled?: boolean;
}

/**
 * Hook to compute related intelligence for a source entity.
 * Uses memoization to avoid recomputation on unrelated renders.
 */
export function useRelatedIntel(
  sourceId: string | undefined,
  options: UseRelatedIntelOptions = {},
): RelatedIntel | null {
  const { types, limit, enabled = true } = options;

  const drones = useDrones();
  const dispatches = useDispatches();
  const names = useSystemNames();

  const intel = useMemo(() => {
    if (!enabled || !sourceId) return null;

    const result = computeRelatedIntel(sourceId, drones, dispatches, [], names.of);

    // Apply type filter
    let edges = result.edges;
    if (types && types.length > 0) {
      const typeSet = new Set(types);
      edges = edges.filter((e) => typeSet.has(e.type));
    }

    // Apply limit
    if (limit && limit > 0) {
      edges = edges.slice(0, limit);
    }

    return {
      ...result,
      edges,
    };
  }, [sourceId, drones, dispatches, names, types, limit, enabled]);

  return intel;
}
