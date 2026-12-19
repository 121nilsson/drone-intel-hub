import { cn } from "@/lib/utils";

const TONE = {
  primary: "bg-primary",
  danger: "bg-destructive",
  muted: "bg-muted-foreground/60",
  faint: "bg-border",
} as const;

export type SplitTone = keyof typeof TONE;

/**
 * One whole split into its parts, as a single bar: verified against rejected against uncertain, or
 * what a reader said. The parts' own counts are written next to it by the caller; the bar only
 * shows proportion, so its label carries the numbers for a screen reader.
 */
export function SplitBar({
  parts,
  label,
  className,
  height = "h-2",
}: {
  parts: readonly { n: number; label: string; tone: SplitTone }[];
  label: string;
  className?: string;
  height?: string;
}) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  return (
    <div
      role="img"
      aria-label={`${label}: ${parts.map((p) => `${p.n} ${p.label}`).join(", ")}`}
      className={cn("flex gap-0.5 overflow-hidden rounded-sm", height, className)}
    >
      {total === 0 ? (
        <div className="flex-1 bg-border" />
      ) : (
        parts
          .filter((p) => p.n > 0)
          .map((p) => <div key={p.label} className={TONE[p.tone]} style={{ flex: p.n }} />)
      )}
    </div>
  );
}
