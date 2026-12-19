import { cn } from "@/lib/utils";

/**
 * A measured error rate against its budget: a dot at the rate seen, a bar to its one-sided 95 %
 * upper bound, and a dashed line at the budget. One look for every error budget, so a reader learns
 * it once. The bound, not the dot, decides: a bar that crosses the line is over budget even when the
 * dot sits under it.
 */
export function BoundMeter({
  rate,
  bound,
  budget,
  max,
  over,
  short = false,
  label,
}: {
  /** Errors over decided cases; null when nothing is decided yet. */
  rate: number | null;
  bound: number;
  budget: number;
  /** The axis end, shared by meters drawn above each other so they compare. */
  max: number;
  over: boolean;
  /** Too few cases to tell: drawn muted, so a bar past the line does not read as a verdict. */
  short?: boolean;
  label: string;
}) {
  const at = (v: number) => `${Math.min(100, (Math.max(0, v) / max) * 100)}%`;
  const tone = over ? "bg-destructive" : short ? "bg-muted-foreground/60" : "bg-primary";
  return (
    <div role="img" aria-label={label} className="relative h-5 min-w-0">
      <div aria-hidden className="absolute inset-x-0 top-[9px] h-0.5 rounded-full bg-border/60" />
      {rate !== null && (
        <>
          <div
            aria-hidden
            className={cn("absolute top-2 h-1 rounded-full", tone)}
            style={{ left: at(rate), width: `calc(${at(bound)} - ${at(rate)})` }}
          />
          <div
            aria-hidden
            className={cn("absolute top-[5px] size-2.5 -translate-x-1/2 rounded-full", tone)}
            style={{ left: at(rate) }}
          />
        </>
      )}
      <div
        aria-hidden
        className="absolute inset-y-0 border-l border-dashed border-muted-foreground"
        style={{ left: at(budget) }}
      />
    </div>
  );
}
