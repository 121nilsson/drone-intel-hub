import type { SpecClaim } from "@/entities/drone/types";
import { ChipButton } from "@/shared/ui/primitives";
import { correctionMark, describeCorrection } from "@/shared/ui/correction";
import { ISSUE_LABEL } from "./provenance-labels";

/** Short chip naming a claim's source; tapping opens the provenance sheet. */
export function ClaimChip({ claim, onOpen }: { claim: SpecClaim; onOpen: () => void }) {
  const fix = claim.autoCorrection;
  const rejected = claim.review?.verdict === "rejected";
  return (
    <ChipButton onClick={onOpen} dim={rejected} title={`Open provenance: ${claim.source}`}>
      {/* min-w-0: a flex item's default min-width is its content size, so without this the
          source string refuses to shrink and the ellipsis never appears. */}
      <span className="min-w-0 truncate">{claim.source}</span>
      {claim.date && <span className="shrink-0 opacity-70">· {claim.date.slice(5, 10)}</span>}
      {fix && (!claim.review || fix.applied) && (
        <span className="shrink-0 opacity-70" title={describeCorrection(fix)}>
          {fix.applied ? "Application recorded previously" : correctionMark(fix)}
        </span>
      )}
      {claim.review && (
        <span
          className={`shrink-0 ${rejected ? "text-destructive line-through" : "text-primary"}`}
          title={
            rejected
              ? `Rejected by an analyst — ${ISSUE_LABEL[claim.review.issue ?? "value"]}`
              : "Confirmed by an analyst"
          }
        >
          {rejected ? "✕ rejected" : "✓ confirmed"}
        </span>
      )}
    </ChipButton>
  );
}
