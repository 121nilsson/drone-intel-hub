import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { useIncidents } from "@/shared/infra/incidents/use-incidents";
import { eventsText } from "@/shared/ui/event-labels";
import { SituationMap } from "@/shared/ui/map/situation-map";

/** The widest period there is: a system is seldom reported twice in a week. */
const DAYS = 90;

/** Where the system was reported lately. Nothing when none of its events has a place. */
export function SystemEventMap({ systemId }: { systemId: string }) {
  const navigate = useNavigate();
  const { data, status } = useIncidents(DAYS);
  const placed = useMemo(
    () =>
      (data?.incidents ?? []).filter((i) => i.place && i.systems.some((s) => s.id === systemId)),
    [data, systemId],
  );
  if (status === "failed" && !data)
    return (
      <p className="px-(--panel-pad) pt-3 text-[13px] text-warning">
        The map of these events could not be loaded.
      </p>
    );
  if (!placed.length) return null;
  return (
    <div className="border-b border-border p-(--panel-pad)">
      <SituationMap
        incidents={placed}
        onSelect={(place) =>
          place && void navigate({ to: "/events", search: { days: DAYS, system: systemId, place } })
        }
        label="Map of this system's events that have a place"
        className="h-64 lg:h-80"
      />
      <p className="mt-2 text-[13px] text-muted-foreground">
        {eventsText(placed.length)} with a place in the last {DAYS} days
        {status === "failed" && " (could not be refreshed)"}.{" "}
        <Link
          to="/events"
          search={{ days: DAYS, system: systemId }}
          className="font-medium text-primary underline-offset-[3px] hover:underline"
        >
          Open in events
        </Link>
      </p>
    </div>
  );
}
