import type { Drone } from "@/entities/drone/types";
import { readerHolds, readerObjects } from "@/entities/drone/claim-review";
import { readerOpposes } from "@/entities/drone/entailment-verdict";

export interface ReaderCounts {
  supported: number;
  /** Every way the reader opposed a claim: contradicted, not found, and the legacy verdict. */
  unsupported: number;
  uncertain: number;
  /** Objections that take a claim out of the count (a subset of the three above). */
  objected: number;
  /** Verified values it holds as unconfirmed (a subset too). */
  held: number;
}

/** What the second reader said about the catalogue's claims, counted from the claims themselves. */
export function readerCounts(drones: readonly Drone[]): ReaderCounts {
  const c: ReaderCounts = { supported: 0, unsupported: 0, uncertain: 0, objected: 0, held: 0 };
  for (const d of drones)
    for (const s of d.specs)
      for (const claim of s.claims) {
        const verdict = claim.entailment?.verdict;
        if (!verdict) continue;
        if (readerObjects(claim)) c.objected++;
        if (readerHolds(claim)) c.held++;
        c[
          verdict === "supported"
            ? "supported"
            : readerOpposes(verdict)
              ? "unsupported"
              : "uncertain"
        ]++;
      }
  return c;
}
