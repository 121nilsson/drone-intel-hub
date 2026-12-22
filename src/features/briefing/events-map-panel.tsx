import { Link, useNavigate } from "@tanstack/react-router";
import { MapPinned } from "lucide-react";
import type { IncidentsState } from "@/shared/infra/incidents/use-incidents";
import { eventsText } from "@/shared/ui/event-labels";
import { SituationMap } from "@/shared/ui/map/situation-map";
import { Btn, Panel } from "@/shared/ui/primitives";

/** Where the week's events were reported; a mark opens its place on the Events page. */
export function EventsMapPanel({ week }: { week: IncidentsState & { retry: () => void } }) {
  const navigate = useNavigate();
  const all = week.data?.incidents ?? [];
  const placed = all.filter((i) => i.place).length;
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
      {week.status === "failed" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <p className="min-w-0 flex-1 text-muted-foreground">
            The week's events could not be loaded: {week.error}
          </p>
          <Btn variant="ghost" size="sm" onClick={week.retry}>
            Try again
          </Btn>
        </div>
      ) : (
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
              {placed} of {eventsText(all.length)} this week on the map; the others state no place
              we could find. It shows where our sources report, not where most happens.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
