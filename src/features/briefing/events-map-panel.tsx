import { Link, useNavigate } from "@tanstack/react-router";
import { MapPinned } from "lucide-react";
import type { IncidentsResult } from "@/shared/infra/incidents/use-incidents";
import { cn } from "@/lib/utils";
import { unplacedReasons } from "@/features/briefing/week-events";
import { UNPLACED_LABEL } from "@/shared/ui/event-labels";
import { SituationMap } from "@/shared/ui/map/situation-map";
import { Btn, Panel } from "@/shared/ui/primitives";

/** Where the week's events were reported; a mark opens its place on the Events page. */
export function EventsMapPanel({ week }: { week: IncidentsResult }) {
  const navigate = useNavigate();
  const all = week.data?.incidents ?? [];
  const placed = all.filter((i) => i.place).length;
  const why = unplacedReasons(all)
    .map((r) => `${UNPLACED_LABEL[r.reason].toLowerCase()} (${r.count})`)
    .join("; ");
  return (
    <Panel
      icon={MapPinned}
      title="Where events were reported"
      right={
        <Link
          to="/events"
          className="text-[13px] font-medium text-primary underline-offset-[3px] hover:underline"
        >
          Open events
        </Link>
      }
    >
      {week.status === "failed" && (
        <div
          role="alert"
          className={cn("flex flex-wrap items-center gap-3 text-sm", week.data && "mb-3")}
        >
          <p className="min-w-0 flex-1 text-muted-foreground">
            {week.data
              ? `The week's events could not be refreshed. Shown is what was read ${new Date(week.data.generatedAt).toLocaleString()}.`
              : `The week's events could not be loaded: ${week.error}`}
          </p>
          <Btn variant="ghost" size="sm" onClick={week.retry}>
            Try again
          </Btn>
        </div>
      )}
      {(week.data || week.status === "loading") && (
        <>
          <SituationMap
            incidents={all}
            onSelect={(place) => place && void navigate({ to: "/events", search: { place } })}
            label="Map of the week's events that have a place"
            className="h-72 lg:h-96"
            note={
              week.status === "loading"
                ? "Loading events…"
                : placed
                  ? undefined
                  : "No event this week has a place on the map"
            }
          />
          {week.data && (
            <p className="mt-2 text-[13px] text-muted-foreground">
              On the map are {placed} of the {all.length} strikes, shootdowns, sightings and
              captures reported this week.{why && ` Not on it: ${why}.`} It shows where our sources
              report, not where most happens.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
