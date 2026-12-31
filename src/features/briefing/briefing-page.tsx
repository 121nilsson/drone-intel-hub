import { useEffect, useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import { DomainCoverage } from "./domain-coverage";
import { useIncidents } from "@/shared/infra/incidents/use-incidents";
import { useDispatches, useDrones, useServices } from "@/shared/infra/use-services";
import { WEEK_MS, buildBriefing, entryResolver } from "@/entities/briefing/briefing-data";
import { EngineLine } from "@/features/briefing/engine-line";
import { EventsMapPanel } from "@/features/briefing/events-map-panel";
import { EventsPanel } from "@/features/briefing/events-panel";
import { FiguresPanel } from "@/features/briefing/figures-panel";
import { Kpis } from "@/features/briefing/kpis";
import { useWeek } from "@/features/briefing/use-week";
import { RadarPanel } from "@/features/briefing/radar-panel";
import { ReportsPanel } from "@/features/briefing/reports-panel";
import { MostReportedPanel, NewSystemsPanel } from "@/features/briefing/system-panels";
import { SummaryPanel } from "@/features/briefing/summary-panel";
import { useExecutiveSummary } from "@/features/briefing/use-executive-summary";
import { Loading, PageTitle } from "@/shared/ui/primitives";

const columns = "grid items-start gap-4 lg:grid-cols-2";

export function BriefingPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted)
    return (
      <p className="animate-pulse font-mono text-sm text-muted-foreground">Loading briefing…</p>
    );
  return <Briefing />;
}

function Briefing() {
  const drones = useDrones();
  const dispatches = useDispatches();
  const svc = useServices();
  const { attached } = svc;
  const [now] = useState(() => Date.now());
  const week = useIncidents(7);
  const incidents = week.data?.incidents;
  const stored = svc.drones.list();
  const resolve = useMemo(() => entryResolver(drones, stored), [drones, stored]);
  // Memoised so unrelated re-renders never rebuild the context (and with it, the summary request).
  const brief = useMemo(
    () => buildBriefing(drones, dispatches, now, incidents, resolve),
    [drones, dispatches, now, incidents, resolve],
  );
  const { events, figures, thisWeek, lastWeek, reports, why, newBefore } = useWeek({
    drones,
    now,
    filed: brief.events,
    incidents,
    resolve,
  });
  // Where the browser writes the summary itself it must not do so from half the week, so it waits
  // for the incidents. If they cannot be read it is written without them.
  const executive = useExecutiveSummary(
    brief.context,
    attached && week.status !== "loading" && !week.refreshing,
  );

  // Until the store attaches, the brief reads as an empty week — hold a loading state instead.
  if (!attached) return <Loading label="Loading briefing…" />;

  return (
    <div className="space-y-4 pb-4">
      <PageTitle
        className="mb-5"
        subtitle="7-day tactical intelligence briefing"
        aside={
          <time
            dateTime={new Date(now).toISOString()}
            className="flex items-center gap-2 text-[13px] text-muted-foreground"
          >
            <CalendarDays className="size-4" aria-hidden />
            {new Date(now).toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </time>
        }
      >
        Unmanned systems: weekly shifts
      </PageTitle>

      <Kpis
        week={week}
        counts={thisWeek.counts}
        before={lastWeek && lastWeek.counts}
        newSystems={{
          count: brief.newSystems.length,
          withMaker: brief.newSystems.filter((d) => d.manufacturer).length,
          before: newBefore,
        }}
        now={now}
      />

      <SummaryPanel executive={executive} dispatches={dispatches} now={now} />

      <FiguresPanel figures={figures} />

      <div className={columns}>
        <EventsPanel
          events={events}
          loading={week.status === "loading"}
          incomplete={week.status === "failed" && !week.data}
        />
        <EventsMapPanel week={week} />
      </div>

      <ReportsPanel reports={reports} />

      <div className={columns}>
        <MostReportedPanel
          reported={brief.reported}
          before={lastWeek ? lastWeek.tally : null}
          why={why}
        />
        <NewSystemsPanel systems={brief.newSystems} />
      </div>

      <RadarPanel />

      <DomainCoverage reported={brief.reported} />
      <EngineLine since={now - WEEK_MS} />
    </div>
  );
}
