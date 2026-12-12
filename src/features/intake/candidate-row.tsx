import { useState } from "react";
import { Btn, Tag } from "@/shared/ui/primitives";
import type { Candidate } from "@/entities/drone/types";
import type { QueueStanding } from "@/entities/drone/queue-standing";
import { CandidateCard } from "./candidate-card";
import { rowSummary } from "./queue-plan";

/**
 * A candidate as one compact line: name, outlet, confidence and the standing's date. It opens to
 * the full card. The card is only rendered while open, so a long list stays a small DOM.
 */
export function CandidateRow({
  c,
  standing,
  now,
}: {
  c: Candidate;
  standing?: QueueStanding;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  const row = rowSummary(c, standing, now);
  return (
    <li className="min-w-0 border border-border bg-background/50">
      <Btn
        variant="quiet"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 p-2 font-sans"
      >
        <span className="font-mono text-xs" aria-hidden>
          {open ? "▾" : "▸"}
        </span>
        <span className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">
          {row.name}
        </span>
        <span className="max-w-[40%] truncate font-mono text-xs text-muted-foreground">
          {row.outlet}
        </span>
        <Tag
          tone={row.confidencePct > 75 ? "primary" : row.confidencePct > 50 ? "accent" : "danger"}
        >
          {row.confidencePct}%
        </Tag>
        <span className="w-28 text-right font-mono text-xs">{row.when}</span>
      </Btn>
      {open && (
        <div className="border-t border-border p-2">
          <CandidateCard c={c} {...(standing ? { standing } : {})} />
        </div>
      )}
    </li>
  );
}
