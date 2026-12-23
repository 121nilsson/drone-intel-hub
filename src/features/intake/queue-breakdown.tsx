import type { ReactNode } from "react";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import type { QueueStandingKind } from "@/entities/drone/queue-standing";
import { RECENT_DAYS } from "./candidate-facts";
import { nextLine, type StandingGroup } from "./queue-plan";

/**
 * What the system is waiting for, one block per standing, soonest first. Each states its count, its
 * sentence and when the next ones resolve, and opens to its candidates. Only the open one renders
 * them, so the page stays small however long the queue is.
 */
export function QueueBreakdown({
  groups,
  open,
  onToggle,
  now,
  children,
}: {
  groups: readonly StandingGroup[];
  open: QueueStandingKind | null;
  onToggle: (standing: QueueStandingKind | null) => void;
  /** The page's clock, so a date that falls today reads "today". */
  now?: number;
  /** The candidates of the open group. */
  children: (group: StandingGroup) => ReactNode;
}) {
  if (!groups.length) return null;
  return (
    <ul className="space-y-2">
      {groups.map((g) => {
        const isOpen = open === g.standing;
        return (
          <DisclosureRow
            key={g.standing}
            title={g.label}
            count={g.count.toLocaleString("en-US")}
            meta={
              <>
                <span>{nextLine(g, now)}</span>
                <span>
                  {g.recent.toLocaleString("en-US")} came in the last {RECENT_DAYS} days
                </span>
              </>
            }
            description={g.resolves}
            open={isOpen}
            onToggle={() => onToggle(isOpen ? null : g.standing)}
          >
            {isOpen && children(g)}
          </DisclosureRow>
        );
      })}
    </ul>
  );
}
