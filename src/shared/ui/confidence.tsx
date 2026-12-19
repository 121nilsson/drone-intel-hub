import { cn } from "@/lib/utils";

/**
 * A confidence as a figure and a short bar. Neutral between the two thresholds that act on it; red
 * below the one that discards, green at or above the one that merges. The thresholds come from the
 * caller (the live settings), so the colour never disagrees with what the pipeline does. Without
 * them the meter stays neutral rather than guessing cut-offs.
 */
export function ConfidenceMeter({
  value,
  discardBelow,
  mergeFrom,
  className,
}: {
  /** 0..1 */
  value: number;
  discardBelow?: number | undefined;
  mergeFrom?: number | undefined;
  className?: string | undefined;
}) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  const low = discardBelow !== undefined && value < discardBelow;
  const high = mergeFrom !== undefined && value >= mergeFrom;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-2", className)}>
      <span aria-hidden className="relative h-1 w-12 overflow-hidden rounded-full bg-border">
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            low ? "bg-destructive" : high ? "bg-success" : "bg-input",
          )}
          style={{ width: `${pct}%` }}
        />
      </span>
      <span
        className={cn(
          "w-9 text-right font-mono text-xs tabular-nums",
          low ? "text-destructive" : "text-foreground",
        )}
      >
        {pct}%
      </span>
    </span>
  );
}

export interface ScaleStop {
  /** 0..1 */
  at: number;
  label: string;
}

/** Stops closer than this share a label line, so the earlier one is anchored left of its mark. */
const CROWDED = 0.08;

/**
 * The 0..100 band with the thresholds that act on a value marked along it, and an optional marker
 * for one value. Bands step from a red tint below the first stop through neutral shades, so the
 * scale reads as "discarded here, kept from here on" without a colour per band.
 */
export function ThresholdScale({
  stops,
  marker,
  label,
}: {
  stops: readonly ScaleStop[];
  marker?: { at: number; label: string } | undefined;
  /** What the scale measures, for screen readers. */
  label: string;
}) {
  const sorted = [...stops].sort((a, b) => a.at - b.at);
  const edges = [0, ...sorted.map((s) => s.at), 1];
  const shades = ["bg-destructive/20", "bg-secondary", "bg-border", "bg-input/50", "bg-input/70"];
  const anchor = (i: number) => {
    const s = sorted[i]!;
    if (i < sorted.length - 1 && sorted[i + 1]!.at - s.at < CROWDED) return "-translate-x-full";
    if (i > 0 && s.at - sorted[i - 1]!.at < CROWDED) return "translate-x-0";
    return "-translate-x-1/2";
  };
  const pct = (x: number) => `${Math.min(100, Math.max(0, x * 100))}%`;
  return (
    <figure className="m-0" aria-label={label}>
      <div className="relative h-12">
        <div className="absolute inset-x-0 top-4 flex h-2.5 gap-0.5 overflow-hidden rounded-sm">
          {edges.slice(1).map((end, i) => (
            <span
              key={i}
              className={shades[Math.min(i, shades.length - 1)]}
              style={{ width: pct(end - edges[i]!) }}
            />
          ))}
        </div>
        {sorted.map((s, i) => (
          <span
            key={s.label}
            className={cn(
              "absolute top-8 whitespace-nowrap font-mono text-2xs text-muted-foreground",
              anchor(i),
            )}
            style={{ left: pct(s.at) }}
          >
            {Math.round(s.at * 100)} {s.label}
          </span>
        ))}
        {marker && (
          <>
            <span
              aria-hidden
              className="absolute top-2 h-6 w-0.5 -translate-x-1/2 rounded-full bg-primary"
              style={{ left: pct(marker.at) }}
            />
            <span
              className="absolute -top-2 -translate-x-1/2 whitespace-nowrap font-mono text-2xs text-primary"
              style={{ left: pct(marker.at) }}
            >
              {marker.label}
            </span>
          </>
        )}
      </div>
    </figure>
  );
}
