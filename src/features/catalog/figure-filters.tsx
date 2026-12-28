import { useId, useState } from "react";
import {
  FIGURE_MEASURES,
  parseFigureFilters,
  type FigureMeasure,
} from "@/entities/drone/figure-filter";
import { Input } from "@/shared/ui/fields";
import { FilterChip } from "@/shared/ui/filters";
import { Btn } from "@/shared/ui/primitives";
import { typedBound } from "./figure-bounds";

/** The measures shown before "More figures": what most systems with a figure have one for. */
const FIRST = 4;
const SIDES = ["min", "max"] as const;
type Side = (typeof SIDES)[number];

function Bound({
  measure,
  side,
  value,
  onCommit,
}: {
  measure: FigureMeasure;
  side: Side;
  value: number | undefined;
  onCommit: (next: number | undefined) => void;
}) {
  // What is being typed; the URL is the truth again once it is applied.
  const [draft, setDraft] = useState<string>();
  const bad = draft !== undefined && typedBound(draft) === null;
  const commit = () => {
    if (draft === undefined) return;
    const next = typedBound(draft);
    // Text that is no number stays, marked, and changes nothing.
    if (next === null) return;
    setDraft(undefined);
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      value={draft ?? value ?? ""}
      inputMode="decimal"
      placeholder={side}
      aria-label={`${measure.label}, ${side === "min" ? "at least" : "at most"}, ${measure.unit}`}
      aria-invalid={bad || undefined}
      title={bad ? "Write a number" : undefined}
      className="min-h-[30px] w-full px-2 py-1 font-mono text-xs aria-invalid:border-destructive"
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

/**
 * Bounds on what a system can do. A system without a figure for the measure is left out while a
 * bound is on, so each label says how many have one.
 */
export function FigureFilters({
  value,
  confirmedOnly,
  known,
  onBound,
  onConfirmedOnly,
}: {
  value: readonly string[];
  confirmedOnly: boolean;
  /** How many systems have a figure, per measure id. */
  known: Readonly<Record<string, number>>;
  onBound: (measure: FigureMeasure, side: Side, next: number | undefined) => void;
  onConfirmedOnly: (next: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const note = useId();
  const filters = parseFigureFilters(value);
  const of = (m: FigureMeasure) => filters.find((f) => f.measure === m);
  const shown = FIGURE_MEASURES.filter((m, i) => open || i < FIRST || of(m));
  return (
    <fieldset className="min-w-0 space-y-3" aria-describedby={note}>
      <legend className="mb-1 text-xs font-medium text-muted-foreground">Figures</legend>
      <p id={note} className="text-2xs text-muted-foreground">
        Only systems with a figure can match.
      </p>
      {shown.map((m) => {
        const f = of(m);
        const crossed = f?.min !== undefined && f.max !== undefined && f.min > f.max;
        return (
          <div key={m.id} className="space-y-1">
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span>
                {m.label} <span className="text-muted-foreground">{m.unit}</span>
              </span>
              <span className="text-2xs text-muted-foreground">known for {known[m.id] ?? 0}</span>
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {SIDES.map((side) => (
                <Bound
                  key={side}
                  measure={m}
                  side={side}
                  value={f?.[side]}
                  onCommit={(n) => onBound(m, side, n)}
                />
              ))}
            </div>
            {crossed && (
              <p role="status" className="text-2xs text-destructive">
                The minimum is above the maximum, so nothing matches.
              </p>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <Btn variant="link" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Fewer figures" : "More figures"}
        </Btn>
        {filters.length > 0 && (
          <FilterChip pressed={confirmedOnly} onClick={() => onConfirmedOnly(!confirmedOnly)}>
            Confirmed figures only
          </FilterChip>
        )}
      </div>
    </fieldset>
  );
}
