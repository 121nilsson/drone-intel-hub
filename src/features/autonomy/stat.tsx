import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/shared/ui/primitives";

/** One figure on the autonomy pages: a label, the value, and what it is measured against. */
export function Stat({
  label,
  value,
  hint,
  flat,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** Inside a `Figures` band, which draws the hairlines, rather than a card of its own. */
  flat?: boolean;
}) {
  const body = (
    <>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-mono text-xl tabular-nums text-foreground">{value}</span>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </>
  );
  if (flat) return <div className="flex min-w-0 flex-col gap-0.5 bg-card px-4 py-3">{body}</div>;
  return <Card className="gap-1 p-3">{body}</Card>;
}

/** Figures side by side in one band, split by hairlines, across the full width of a panel. */
export function Figures({
  children,
  cols,
  className,
}: {
  children: ReactNode;
  cols: 2 | 3 | 4;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "-mx-(--panel-pad) grid gap-px border-y border-border bg-border",
        cols === 2 && "sm:grid-cols-2",
        cols === 3 && "sm:grid-cols-3",
        cols === 4 && "sm:grid-cols-2 lg:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
