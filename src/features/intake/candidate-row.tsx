import { useState } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import type { Candidate } from "@/entities/drone/types";
import type { QueueStanding } from "@/entities/drone/queue-standing";
import { useSystemNames } from "@/shared/infra/use-services";
import { CandidateCard } from "./candidate-card";
import type { LikelySystem } from "./candidate-facts";
import { rowSummary } from "./queue-plan";

/**
 * A candidate as one compact line: the system it likely is, who reports it, how long it has waited
 * and when it is settled. It opens to the full card, which is only rendered while open, so a long
 * list stays a small DOM.
 */
export function CandidateRow({
  c,
  system,
  outlets,
  standing,
  now,
}: {
  c: Candidate;
  system: LikelySystem;
  /** Outlets that report the same name or entry, this one included. */
  outlets: number;
  standing?: QueueStanding;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  const names = useSystemNames();
  const row = rowSummary(c, system, outlets, standing, now, names.of);
  return (
    <DisclosureRow
      size="sm"
      title={row.name}
      meta={
        <>
          <span className="max-w-[16rem] truncate">{row.reportedBy}</span>
          <span>{row.age}</span>
          <span className="sm:w-24 sm:text-right">{row.when}</span>
        </>
      }
      open={open}
      onToggle={() => setOpen(!open)}
    >
      {open && (
        <CandidateCard
          c={c}
          system={system}
          outlets={outlets}
          now={now}
          {...(standing ? { standing } : {})}
        />
      )}
    </DisclosureRow>
  );
}
