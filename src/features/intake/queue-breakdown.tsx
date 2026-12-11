import { ChipButton } from "@/shared/ui/primitives";
import type { QueueStandingKind } from "@/entities/drone/queue-standing";

/**
 * Why the pending candidates are still pending, as (standing, count). A click filters the queue to
 * one standing; a second click on it, or "All", clears the filter.
 */
export function QueueBreakdown({
  rows,
  total,
  selected,
  onSelect,
}: {
  rows: readonly { standing: QueueStandingKind; label: string; count: number }[];
  total: number;
  selected: QueueStandingKind | null;
  onSelect: (standing: QueueStandingKind | null) => void;
}) {
  if (!rows.length) return null;
  return (
    <div className="mb-4">
      <p className="mb-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
        Why they are still here
      </p>
      <div className="flex flex-wrap gap-1.5">
        <ChipButton
          onClick={() => onSelect(null)}
          title="Show every pending candidate"
          dim={selected !== null}
        >
          {selected === null ? "● " : ""}All · {total}
        </ChipButton>
        {rows.map((r) => (
          <ChipButton
            key={r.standing}
            onClick={() => onSelect(selected === r.standing ? null : r.standing)}
            title={`Show only: ${r.label}`}
            dim={selected !== null && selected !== r.standing}
          >
            {selected === r.standing ? "● " : ""}
            {r.label} · {r.count}
          </ChipButton>
        ))}
      </div>
    </div>
  );
}
