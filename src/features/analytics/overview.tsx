import { Link } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";
import type { Chart } from "@/entities/analytics/charts";
import { headlineStanding } from "@/entities/analytics/confirmed-headline";
import { useAttached, useDrones } from "@/shared/infra/use-services";
import { pct } from "@/shared/ui/format";
import { Loading, Panel } from "@/shared/ui/primitives";
import { overviewAnswers } from "./overview-answers";

/** The number the project is steered by. Only today's: no sample holds it, so there is no curve. */
export function ConfirmedToday() {
  const drones = useDrones();
  const attached = useAttached();
  const s = useMemo(() => headlineStanding(drones), [drones]);
  if (!attached) return <Loading label="Loading the catalogue…" />;
  const n = (v: number) => v.toLocaleString("en-US");
  return (
    <Panel title="Systems with a confirmed headline figure">
      <p className="text-3xl font-semibold tabular-nums">
        {n(s.confirmed)}{" "}
        <span className="text-base font-normal text-muted-foreground">
          of {n(s.entries)}
          {s.entries > 0 && `, ${pct(s.confirmed / s.entries)}`}
        </span>
      </p>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        The headline figure is the first one a system is listed with. For {n(s.unconfirmed)} it is
        unconfirmed, and {n(s.entries - s.confirmed - s.unconfirmed)} have none. This is today's
        count; it is not recorded over time.{" "}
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
