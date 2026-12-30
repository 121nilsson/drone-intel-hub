import { Link } from "@tanstack/react-router";
import { CalendarRange } from "lucide-react";
import type { ReactNode } from "react";
import type { EventRow, EventRows } from "@/features/briefing/week-events";
import { eventWords } from "@/features/briefing/week-reports";
import { SystemLink } from "@/features/briefing/system-link";
import { CompactList, CompactRow } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import {
  EVENT_KIND_ICON,
  WEAPON_LABEL,
  dayText,
  eventDateText,
  outletsText,
} from "@/shared/ui/event-labels";
import { EmptyNote, Loading, Panel } from "@/shared/ui/primitives";

const SHOWN = 10;

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What happened and where; a strike, shootdown, sighting or capture opens on the Events page. */
function what(row: EventRow): ReactNode {
  const words = sentence(eventWords(row));
  if (!row.incident) return words;
  return (
    <Link
      to="/events"
      search={{ incident: row.incident.id }}
      className="relative z-10 underline-offset-[3px] hover:underline"
    >
      {words}
    </Link>
  );
}

function systems(row: EventRow): ReactNode {
  if (!row.systems.length) {
    const weapons = row.incident?.weapons.filter((w) => w !== "not_stated") ?? [];
    return weapons.length
      ? `${weapons.map((w) => WEAPON_LABEL[w]).join(", ")}, system not named`
      : "System not named";
  }
  return row.systems.map((s, i) => (
    <span key={s.id}>
      {i > 0 && ", "}
      <SystemLink drone={s} />
    </span>
  ));
}

const dateOf = (row: EventRow): string =>
  row.event ? (row.event.date ? eventDateText(row.event) : "") : row.date ? dayText(row.date) : "";

/** What the week's reports say happened, the most widely reported first. */
export function EventsPanel({
  events,
  loading = false,
  incomplete = false,
}: {
  events: EventRows;
  /** The strikes, shootdowns, sightings and captures are still on their way. */
  loading?: boolean;
  /** Those of no system could not be read. */
  incomplete?: boolean;
}) {
  if (loading)
    return (
      <Panel icon={CalendarRange} title="Events">
        <Loading label="Loading events…" />
      </Panel>
    );
  const { rows, ahead, thisWeek } = events;
  const shown = rows.slice(0, SHOWN);
  const earlier = rows.length - thisWeek;
  return (
    <Panel
      icon={CalendarRange}
      title="Events"
      contentClassName={shown.length ? "@container p-0" : undefined}
      right={
        <span className="text-xs text-muted-foreground">
          {thisWeek > shown.length
            ? `${shown.length} most reported of ${thisWeek} this week`
            : `${thisWeek} this week`}
          {earlier > 0 && ` · ${earlier} earlier mentioned`}
        </span>
      }
    >
      {shown.length ? (
        <CompactList className="pt-1.5">
          {shown.map((r) => {
            const Icon = EVENT_KIND_ICON[r.kind];
            const country = r.incident?.country ?? r.event?.country;
            const date = dateOf(r);
            return (
              <CompactRow
                key={r.key}
                lead={
                  country ? (
                    <CountryFlag code={country} />
                  ) : (
                    <Icon aria-hidden className="size-4 text-muted-foreground" />
                  )
                }
                title={what(r)}
                detail={systems(r)}
                value={
                  // Fixed widths, with or without a date, so the columns before it line up.
                  <span className="flex w-20 flex-col py-1 text-xs text-muted-foreground @md:w-38 @md:flex-row @md:justify-end @md:gap-2.5 @md:py-0">
                    {date && <span className="min-w-0 flex-1">{date}</span>}
                    <span className="shrink-0 @md:w-16">{outletsText(r.outlets)}</span>
                  </span>
                }
              />
            );
          })}
        </CompactList>
      ) : (
        <EmptyNote>No events reported this week.</EmptyNote>
      )}
      {(ahead > 0 || incomplete) && (
        <div
          className={
            shown.length
              ? "space-y-1 border-t px-(--panel-pad) py-3 text-xs"
              : "mt-2 space-y-1 text-xs"
          }
        >
          {ahead > 0 && (
            <p className="text-muted-foreground">
              Not listed: {ahead} dated after today, such as planned deliveries.
            </p>
          )}
          {incomplete && (
            <p className="text-warning">
              Events not linked to a system could not be loaded, so they are missing here.
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}
