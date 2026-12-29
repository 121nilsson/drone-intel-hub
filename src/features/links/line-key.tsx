import type { LinkBasis } from "@/entities/link-graph/types";
import { BASIS_LABEL } from "./link-text";
import { LineMark } from "./node-look";

const KEY: readonly { basis: LinkBasis; thick?: true; label: string }[] = [
  { basis: "quoted", label: BASIS_LABEL.quoted },
  { basis: "quoted", thick: true, label: "Quotes in 2 or more reports name both" },
  { basis: "recorded", label: BASIS_LABEL.recorded },
  { basis: "grouped", label: BASIS_LABEL.grouped },
];

/** What each kind of line rests on, under a drawing. */
export function LineKey() {
  return (
    <ul
      aria-label="What a line rests on"
      className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {KEY.map((k) => (
        <li key={k.label} className="inline-flex items-center gap-1.5">
          <LineMark basis={k.basis} thick={!!k.thick} />
          {k.label}
        </li>
      ))}
    </ul>
  );
}
