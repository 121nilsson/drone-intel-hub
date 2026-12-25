import { Link } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";
import type { Chart } from "@/entities/analytics/charts";
import { useHeadline } from "@/shared/infra/analytics/use-headline";
import { useAttached } from "@/shared/infra/use-services";
import { pct } from "@/shared/ui/format";
import { Loading, Panel } from "@/shared/ui/primitives";
import { overviewAnswers } from "./overview-answers";

/** The number the project is steered by; Engine health shows the same one. */
export function ConfirmedToday() {
  const attached = useAttached();
  const { count: s, trend } = useHeadline();
  if (!attached) return <Loading label="Loading the catalogue…" />;
  const n = (v: number) => v.toLocaleString("en-US");
  return (
    <Panel title="Systems with a confirmed headline figure">
      <p className="text-3xl font-semibold tabular-nums">
        {n(s.confirmed)}{" "}
        <span className="text-base font-normal text-muted-foreground">
          of {n(s.systems)}
          {s.systems > 0 && `, ${pct(s.confirmed / s.systems)}`}
        </span>
      </p>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        {trend} {n(s.withFigure - s.confirmed)} more have one that is not confirmed, and{" "}
        {n(s.systems - s.withFigure)} have none. A headline figure is range, speed, endurance,
        payload, weight, size or altitude; systems that are neither unmanned nor counter-drone are
        left out. Of the {n(s.scoped.systems)} known to be one of those two, {n(s.scoped.confirmed)}{" "}
        have a confirmed one
        {s.scoped.systems > 0 && ` (${pct(s.scoped.confirmed / s.scoped.systems)})`}; for the rest
        the system does not know yet what they are.{" "}
        <Link to="/catalog" search={{ ev: "confirmed" }} className="text-primary hover:underline">
          Systems with any confirmed figure
        </Link>
      </p>
    </Panel>
  );
}

/** Four questions, one chart each. */
export function Overview({
  charts,
  previous,
  panel,
}: {
  charts: readonly Chart[];
  /** The same charts over the comparison period, when one is chosen. */
  previous: readonly Chart[] | undefined;
  panel: (chart: Chart, previous?: Chart) => ReactNode;
}) {
  const answers = useMemo(() => overviewAnswers(charts), [charts]);
  const before = useMemo(() => previous && overviewAnswers(previous), [previous]);
  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-x-4 gap-y-6 lg:grid-cols-2">
      {answers.map((a, i) => (
        <section key={a.question} aria-label={a.question} className="min-w-0 space-y-2">
          <h2 className="text-lg font-semibold">{a.question}</h2>
          <p className="text-sm text-muted-foreground">{a.answer}</p>
          {a.chart && panel(a.chart, before?.[i]?.chart)}
        </section>
      ))}
    </div>
  );
}
