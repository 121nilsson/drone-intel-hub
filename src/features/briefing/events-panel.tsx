import { Link } from "@tanstack/react-router";
import { CalendarRange } from "lucide-react";
import type { ReactNode } from "react";
import type { ReportedEventKind } from "@/entities/drone/types";
import { eventTime } from "@/entities/drone/reported-events";
import { incidentDay } from "@/entities/incident/build";
import type { Incident } from "@/entities/incident/types";
import type { WeekEvent } from "@/features/briefing/briefing-data";
import { SystemLink } from "@/features/briefing/system-link";
import { cn } from "@/lib/utils";
import { CompactGroup, CompactList, CompactRow } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import {
  EVENT_KIND_ICON,
  EVENT_KIND_LABEL,
  WEAPON_LABEL,
  dayText,
  eventDateText,
  incidentPlaceText,
} from "@/shared/ui/event-labels";
import { EmptyNote, Panel } from "@/shared/ui/primitives";

const SHOWN = 12;
/** Of those not linked to a system, so a busy week of the others does not push them all out. */
const SHOWN_UNLINKED = 6;

const KINDS = Object.keys(EVENT_KIND_ICON) as ReportedEventKind[];

/** One line of the panel: an event filed under a system, or an incident linked to none. */
interface Row {
  key: string;
  kind: ReportedEventKind;
  day: string;
  title: ReactNode;
  country: string | undefined;
  place: string;
  date: string | undefined;
  outlets: number;
}

const ofSystem = (w: WeekEvent): Row => ({
  key: `${w.drone.id}-${w.event.id}`,
  kind: w.event.kind,
  day: eventTime(w.event),
  title: <SystemLink drone={w.drone} />,
  country: w.event.country,
  place: w.event.place ?? "",
  date: w.event.date && eventDateText(w.event),
  outlets: w.outlets,
});

/** Named by its weapon, since it is linked to no system; it opens on the Events page. */
const ofIncident = (i: Incident): Row => ({
  key: i.id,
  kind: i.kind,
  day: incidentDay(i),
  title: (
    <Link
      to="/events"
      search={{ incident: i.id }}
      className="text-muted-foreground underline-offset-[3px] hover:underline"
    >
      {i.weapons.map((w) => WEAPON_LABEL[w]).join(", ")}, not linked to a system
    </Link>
  ),
  country: i.country,
  place: i.place || i.placeText ? incidentPlaceText(i) : "",
  date: i.date && dayText(i.date),
  outlets: i.outlets,
});

/**
 * The week's events by kind. A date or a second outlet is the exception, so the header says what
 * holds for the rest and a row speaks up only when it differs.
 */
export function EventsPanel({
  events,
  unlinked = [],
  incomplete = false,
}: {
  events: readonly WeekEvent[];
  /** The week's incidents not linked to a system. */
  unlinked?: readonly Incident[];
  /** Those could not be read. */
  incomplete?: boolean;
}) {
  const total = events.length + unlinked.length;
  const shown = [
    ...events.slice(0, SHOWN).map(ofSystem),
    ...unlinked.slice(0, SHOWN_UNLINKED).map(ofIncident),
  ].sort((a, b) => b.day.localeCompare(a.day));
  return (
    <Panel
      icon={CalendarRange}
      title="Events"
      contentClassName={shown.length ? "p-0" : undefined}
      right={
        <span className="text-xs text-muted-foreground">
          {total > shown.length ? `${shown.length} of ${total}` : total} reported this week
          {shown.length > 0 && " · single source and undated unless noted"}
        </span>
      }
    >
      {shown.length ? (
        <CompactList>
          {KINDS.map((kind) => {
            const rows = shown.filter((r) => r.kind === kind);
            if (!rows.length) return null;
            return (
              <CompactGroup
                key={kind}
                icon={EVENT_KIND_ICON[kind]}
                title={kind === "other" ? "Other" : EVENT_KIND_LABEL[kind]}
                count={rows.length}
              >
                {rows.map((r) => {
                  const noted = [r.date ?? "", r.outlets > 1 ? `${r.outlets} outlets` : ""].filter(
                    Boolean,
                  );
                  return (
                    <CompactRow
                      key={r.key}
                      lead={r.country ? <CountryFlag code={r.country} /> : null}
                      title={r.title}
                      detail={r.place}
                      value={
                        noted.length ? (
                          <span className="flex flex-col text-xs text-muted-foreground sm:flex-row sm:gap-2.5">
                            {noted.map((n) => (
                              <span key={n}>{n}</span>
                            ))}
                          </span>
                        ) : undefined
                      }
                    />
                  );
                })}
              </CompactGroup>
            );
          })}
        </CompactList>
      ) : (
        <EmptyNote>No events reported this week.</EmptyNote>
      )}
      {incomplete && (
        <p
          className={cn(
            "text-[13px] text-warning",
            shown.length ? "px-(--panel-pad) pb-3" : "mt-2",
          )}
        >
          Events not linked to a system could not be loaded, so they are missing here.
        </p>
      )}
    </Panel>
  );
}
