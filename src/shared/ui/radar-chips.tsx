import type { AboveRow } from "@/entities/radar/most-reported";
import { SystemChip } from "@/shared/ui/links";
import { Num } from "@/shared/ui/primitives";
import { num, rangeOf } from "./radar-words";

/**
 * Systems above all four weeks before, each with its count of separate outlets and the range then.
 * The first says what is counted. `note` adds what may explain one.
 */
export const AboveChips = ({
  rows,
  note,
}: {
  rows: readonly AboveRow[];
  note?: (row: AboveRow) => string | undefined;
}) => (
  <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
    {rows.map((r, i) => {
      const beside = note?.(r);
      return (
        <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <SystemChip id={r.id} name={r.name} />
          <span>
            <Num>{num(r.steady)}</Num>
            {!i && (r.steady === 1 ? " outlet" : " outlets")}, was{" "}
            <Num>{rangeOf(r.before.min, r.before.max)}</Num>
            {beside && <span className="text-muted-foreground"> · {beside}</span>}
          </span>
        </li>
      );
    })}
  </ul>
);
