import type { ReactNode } from "react";
import { count, rangeText } from "@/shared/ui/radar-words";

/** What the panels of the Radar page's lists are made of. */

export const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

/** How many rows the rule gave in the weeks before: a workload, not how often it was right. */
export function Workload({
  rows,
  one,
  many,
}: {
  rows: readonly number[];
  one: string;
  many: string;
}) {
  const [now = 0, ...before] = rows;
  return (
    <>
      {count(now, one, many)} this week
      {before.length > 0 &&
        `; ${rangeText(before)} a week in the ${count(before.length, "week")} before`}
      .
    </>
  );
}
