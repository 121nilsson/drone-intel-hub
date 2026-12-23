import { medianOnLogScale } from "@/entities/drone/consensus";
import type { Measure, MeasureEnd } from "@/entities/drone/measure-summary";
import { grouped } from "@/shared/ui/format";
import { SystemChip } from "@/shared/ui/links";
import { StandingMarks } from "@/shared/ui/primitives";

/** The figure at one end of a measure and the system that holds it, a click away from its claims. */
export function EndCell({ text, end }: { text: string; end: MeasureEnd }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 font-mono text-xs">
        <span>{grouped(text)}</span>
        {(end.unconfirmed || end.disputed) && (
          <StandingMarks unconfirmed={end.unconfirmed} disputed={end.disputed} />
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <SystemChip id={end.id} name={end.name} />
        {end.shared > 0 && (
          <span className="shrink-0" title={`${end.shared} more with the same figure`}>
            +{end.shared}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * From the lowest figure to the highest on a logarithmic scale, with a dot at the median: a dot far
 * to one side says that the other end is an outlier.
 */
export function SpreadLine({ m }: { m: Measure }) {
  const { span } = m;
  const median = span && medianOnLogScale(span);
  if (!span || !median) return <span className="text-xs text-muted-foreground">—</span>;
  const words = `Median ${grouped(span.text.median)} between ${grouped(span.text.min)} and ${grouped(span.text.max)}, logarithmic scale${median.fromZero ? ", which starts at the lowest figure above zero" : ""}`;
  return (
    <div role="img" aria-label={words} title={words} className="relative h-4 min-w-20">
      <div
        aria-hidden
        className={`absolute inset-x-0 top-[7px] border-t-2 border-border ${median.fromZero ? "border-dashed" : ""}`}
      />
      <div
        aria-hidden
        className="absolute top-[3px] size-2.5 -translate-x-1/2 rounded-full bg-primary"
        style={{ left: `${(median.at * 100).toFixed(1)}%` }}
      />
    </div>
  );
}
