import {
  CalendarRange,
  CircleDot,
  Crosshair,
  Eye,
  Factory,
  Flag,
  FlaskConical,
  ShieldX,
  Sparkles,
  Truck,
  type LucideIcon,
} from "lucide-react";
import type { ReportedEventKind } from "@/entities/drone/types";
import type { WeekEvent } from "@/features/briefing/briefing-data";
import { SystemLink } from "@/features/briefing/system-link";
import { CompactGroup, CompactList, CompactRow } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import { EVENT_KIND_LABEL, eventDateText } from "@/shared/ui/event-labels";
import { EmptyNote, Panel } from "@/shared/ui/primitives";

const SHOWN = 12;

/** In the order the groups are shown; what has no kind of its own comes last. */
const KIND_ICONS: Record<ReportedEventKind, LucideIcon> = {
  strike: Crosshair,
  shootdown: ShieldX,
  capture: Flag,
  sighting: Eye,
  test: FlaskConical,
  unveiling: Sparkles,
  delivery: Truck,
  production: Factory,
  other: CircleDot,
};
const KINDS = Object.keys(KIND_ICONS) as ReportedEventKind[];

/**
 * The week's events by kind. A date or a second outlet is the exception, so the header says what
 * holds for the rest and a row speaks up only when it differs.
 */
export function EventsPanel({ events }: { events: readonly WeekEvent[] }) {
  const shown = events.slice(0, SHOWN);
  return (
    <Panel
      icon={CalendarRange}
      title="Events"
      contentClassName={shown.length ? "p-0" : undefined}
      right={
        <span className="text-xs text-muted-foreground">
          {events.length > SHOWN ? `${SHOWN} of ${events.length}` : events.length} reported this
          week
          {shown.length > 0 && " · single source and undated unless noted"}
        </span>
      }
    >
      {shown.length ? (
        <CompactList>
          {KINDS.map((kind) => {
            const rows = shown.filter((w) => w.event.kind === kind);
            if (!rows.length) return null;
            return (
              <CompactGroup
                key={kind}
                icon={KIND_ICONS[kind]}
                title={kind === "other" ? "Other" : EVENT_KIND_LABEL[kind]}
                count={rows.length}
              >
                {rows.map((w) => {
                  const noted = [
                    w.event.date ? eventDateText(w.event) : "",
                    w.outlets > 1 ? `${w.outlets} outlets` : "",
                  ].filter(Boolean);
                  return (
                    <CompactRow
                      key={`${w.drone.id}-${w.event.id}`}
                      lead={w.event.country ? <CountryFlag code={w.event.country} /> : null}
                      title={<SystemLink drone={w.drone} />}
                      detail={w.event.place ?? ""}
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
    </Panel>
  );
}
