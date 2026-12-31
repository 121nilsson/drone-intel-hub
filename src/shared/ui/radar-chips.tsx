import type { AboveRow } from "@/entities/radar/most-reported";
import { SystemChip } from "@/shared/ui/links";
import { Num } from "@/shared/ui/primitives";
import { rangeOf } from "./radar-words";

/** Systems above all four weeks before, each with its count of separate outlets and the range then. */
export const AboveChips = ({ rows }: { rows: readonly AboveRow[] }) => (
  <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
    {rows.map((r) => (
      <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <SystemChip id={r.id} name={r.name} />
        <span>
          <Num>{r.steady}</Num>, was <Num>{rangeOf(r.before.min, r.before.max)}</Num>
          {r.moreRead && (
            <span className="text-muted-foreground"> (more posts read may explain it)</span>
          )}
        </span>
      </li>
    ))}
  </ul>
);
