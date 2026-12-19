import { cn } from "@/lib/utils";

/** Neutral steps for the parts that are not picked, darkest first. */
const STEPS = [
  "bg-muted-foreground/70",
  "bg-muted-foreground/50",
  "bg-muted-foreground/35",
  "bg-muted-foreground/25",
];

/**
 * One stacked bar for a share of a whole: each part's width is its share. The picked part takes
 * the accent and the others stay in neutral steps, so the bar says where the weight is without a
 * colour per part. The parts' numbers are shown beside it by the caller; the bar itself is drawn
 * for sighted readers and summarised by `label`.
 */
export function ShareBar({
  parts,
  picked,
  label,
  className,
}: {
  parts: readonly { key: string; value: number }[];
  picked?: string | null;
  label: string;
  className?: string;
}) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  if (!total) return null;
  return (
    <div
      role="img"
      aria-label={label}
      className={cn("flex h-2 gap-0.5 overflow-hidden rounded-sm", className)}
    >
      {parts.map((p, i) =>
        p.value > 0 ? (
          <div
            key={p.key}
            className={
              p.key === picked ? "bg-primary" : (STEPS[Math.min(i, STEPS.length - 1)] ?? STEPS[0])
            }
            style={{ width: `${(p.value / total) * 100}%` }}
          />
        ) : null,
      )}
    </div>
  );
}
