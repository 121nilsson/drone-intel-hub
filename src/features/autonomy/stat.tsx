import type { ReactNode } from "react";
import { Card, Eyebrow } from "@/shared/ui/primitives";

/** One figure on the autonomy pages: a label, the value, and what it is measured against. */
export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <Card className="gap-1 p-3">
      <Eyebrow as="span">{label}</Eyebrow>
      <span className="font-mono text-xl tabular-nums text-foreground">{value}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </Card>
  );
}
