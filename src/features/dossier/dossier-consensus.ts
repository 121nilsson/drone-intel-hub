import { consensus } from "@/entities/drone/consensus";
import type { SpecAttribute } from "@/entities/drone/types";

/** Withhold figures a stored application marker could directly change. */
export function dossierConsensus(spec: SpecAttribute) {
  if (spec.claims.some((claim) => !claim.review && claim.autoCorrection?.applied === true))
    return undefined;
  return consensus(spec);
}
