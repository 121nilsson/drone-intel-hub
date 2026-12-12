import type { ReactNode } from "react";
import { Btn } from "@/shared/ui/primitives";
import type { QueueStandingKind } from "@/entities/drone/queue-standing";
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
  children,
}: {
  groups: readonly StandingGroup[];
  open: QueueStandingKind | null;
  onToggle: (standing: QueueStandingKind | null) => void;
  /** The candidates of the open group. */
  children: (group: StandingGroup) => ReactNode;
}) {
  if (!groups.length) return null;
  return (
    <ul className="space-y-2">
      {groups.map((g) => {
        const isOpen = open === g.standing;
        return (
          <li key={g.standing} className="border border-border bg-background/50">
            <Btn
              variant="quiet"
              aria-expanded={isOpen}
              onClick={() => onToggle(isOpen ? null : g.standing)}
              className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 p-3 font-sans"
            >
              <span className="font-mono text-xs" aria-hidden>
                {isOpen ? "▾" : "▸"}
              </span>
              <span className="text-sm font-semibold text-foreground">{g.label}</span>
              <span className="font-mono text-sm tabular-nums text-foreground">{g.count}</span>
              <span className="ml-auto font-mono text-xs">{nextLine(g)}</span>
              <span className="basis-full break-words text-xs">{g.resolves}</span>
            </Btn>
            {isOpen && <div className="border-t border-border p-3">{children(g)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
