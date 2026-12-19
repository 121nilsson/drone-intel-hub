import { useState } from "react";
import { ConfidenceMeter } from "@/shared/ui/confidence";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { cn } from "@/lib/utils";
import type { Candidate } from "@/entities/drone/types";
import type { QueueStanding } from "@/entities/drone/queue-standing";
import { CandidateCard } from "./candidate-card";
import { rowSummary } from "./queue-plan";

/** The thresholds a candidate's confidence is read against: the live settings. */
export interface ConfidenceThresholds {
  discardBelow: number;
  mergeFrom: number;
}

/**
 * A candidate as one compact line: name, outlet, confidence and the standing's date. It opens to
 * the full card. The card is only rendered while open, so a long list stays a small DOM.
 */
export function CandidateRow({
  c,
  standing,
  now,
  thresholds,
}: {
  c: Candidate;
  standing?: QueueStanding;
  now: number;
  thresholds?: ConfidenceThresholds | undefined;
}) {
  const [open, setOpen] = useState(false);
  const row = rowSummary(c, standing, now);
  return (
    <DisclosureRow
      size="sm"
      title={row.name}
      meta={
        <>
          <span className="max-w-[16rem] truncate">{row.outlet}</span>
          <ConfidenceMeter
            value={c.extraction.confidence}
            discardBelow={thresholds?.discardBelow}
            mergeFrom={thresholds?.mergeFrom}
          />
          <span className={cn("w-24 text-right", c.status === "merged" && "text-success")}>
            {row.when}
          </span>
        </>
      }
      open={open}
      onToggle={() => setOpen(!open)}
    >
      {open && <CandidateCard c={c} {...(standing ? { standing } : {})} />}
    </DisclosureRow>
  );
}
