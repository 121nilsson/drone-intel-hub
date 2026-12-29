import { useState, type ReactNode } from "react";
import { locateClaim, specIdentity } from "@/entities/drone/claim-review";
import type { ConsensusOptions } from "@/entities/drone/consensus";
import type { Drone, SpecAttribute } from "@/entities/drone/types";
import { ClaimChip } from "./claim-chip";
import { ProvenanceSheet } from "./provenance-sheet";
import type { ClaimSelection } from "./provenance-types";

function liveSelection(drone: Drone, sel: ClaimSelection): ClaimSelection | null {
  const found = locateClaim(drone, sel.spec.key, sel.claim);
  return found && specIdentity(found.spec) === specIdentity(sel.spec) ? found : null;
}

/**
 * A figure's claims as chips, and the sheet the chosen one opens. The sheet reads the selection from
 * the live entry, so a verdict given in it shows at once instead of on the copy that was clicked.
 * `publishedAt` dates the chips by their posts.
 */
export function useClaimSheet(
  drone: Drone,
  { publishedAt }: Pick<ConsensusOptions, "publishedAt">,
): {
  chips: (spec: SpecAttribute) => ReactNode;
  sheet: ReactNode;
} {
  const [sel, setSel] = useState<ClaimSelection | null>(null);
  const live = sel ? liveSelection(drone, sel) : null;
  return {
    chips: (spec) => (
      <div className="mt-1.5 flex flex-wrap gap-1">
        {spec.claims.map((claim, i) => (
          <ClaimChip
            key={i}
            claim={claim}
            published={publishedAt?.get(claim.sourceId ?? "")}
            onOpen={() => setSel({ spec, claim })}
          />
        ))}
      </div>
    ),
    sheet: (
      <>
        {sel && !live && (
          <p role="alert" className="text-sm text-destructive">
            The selected claim changed or matches more than one row. Check the current
            specifications.
          </p>
        )}
        <ProvenanceSheet
          selection={live}
          droneId={drone.id}
          droneName={drone.name}
          specs={drone.specs}
          onClose={() => setSel(null)}
        />
      </>
    ),
  };
}
