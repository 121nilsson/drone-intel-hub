import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Box,
  CalendarRange,
  ListFilter,
  ScanLine,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { incidentsBefore } from "@/features/briefing/week-events";
import { useIncidents, type IncidentsResult } from "@/shared/infra/incidents/use-incidents";
import { Card, Num } from "@/shared/ui/primitives";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * A count tile: the number, what stands beside it, and the same count for the week before. With a
 * destination it is a link and says so with an arrow; one whose number cannot be opened as a list
 * is plain, so nothing that looks clickable is a dead end.
 */
function Tile({
  icon: Icon,
  label,
  value,
  note,
  before,
  open,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  note: ReactNode;
  /** The week before in words. */
  before: ReactNode;
  open?: ((content: ReactNode) => ReactNode) | undefined;
}) {
  const body = (
    <div className="flex items-start gap-3 p-3 sm:p-4">
      <span className="hidden size-11 shrink-0 place-items-center rounded-md bg-selected text-primary sm:grid">
        <Icon aria-hidden className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-mono text-[10px] font-medium tracking-wide text-muted-foreground uppercase sm:text-2xs">
          {label}
        </p>
        <p className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
          <Num>{value}</Num>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{note}</p>
        <p className="text-xs text-muted-foreground">{before}</p>
      </div>
      {open && <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
    </div>
  );
  return <Card interactive={!!open}>{open ? open(body) : body}</Card>;
}

const tileClass =
  "block focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2";

const anchor = (hash: string) => (content: ReactNode) => (
  <a href={hash} className={tileClass}>
    {content}
  </a>
);

/** Undefined while it is read, null where it cannot be. */
type Before<T> = T | null | undefined;

const weekBefore = (n: Before<number>): string =>
  n === undefined
    ? "Counting the week before…"
    : n === null
      ? "The week before could not be counted"
      : `${count(n)} the week before`;

function EventsTile({ week, now }: { week: IncidentsResult; now: number }) {
  const month = useIncidents(30);
  const compared = month.data && incidentsBefore(month.data, now);
  return (
    <Tile
      icon={CalendarRange}
      label="Reported events"
      value={week.data ? count(week.data.incidents.length) : week.status === "loading" ? "…" : "?"}
      note={
        week.data || week.status === "loading"
          ? "Strikes, shootdowns, sightings and captures"
          : "The events could not be loaded"
      }
      before={
        !compared
          ? weekBefore(month.status === "loading" ? undefined : null)
          : "unread" in compared
            ? `Not compared: ${compared.unread} ${compared.unread === 1 ? "day" : "days"} of the two weeks not fully read for events`
            : weekBefore(compared.before)
      }
      open={(content) => (
        <Link to="/events" className={tileClass}>
          {content}
        </Link>
      )}
    />
  );
}

export interface KpiCounts {
  figures: { confirmed: number; unconfirmed: number };
  systems: number;
  posts: number;
  outlets: number;
}

export function Kpis({
  week,
  counts,
  before,
  newSystems,
  now,
}: {
  week: IncidentsResult;
  counts: KpiCounts;
  before: Before<KpiCounts>;
  newSystems: { count: number; withMaker: number; before: number };
  now: number;
}) {
  const past = (of: (c: KpiCounts) => number): Before<number> => (before ? of(before) : before);
  return (
    <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
      <Tile
        icon={ListFilter}
        label="Confirmed figures, first reported"
        value={count(counts.figures.confirmed)}
        note={`and ${count(counts.figures.unconfirmed)} unconfirmed`}
        before={
          <span title="Counted the same way, by the checks as they stand today. Last week's figures have had a week longer to be confirmed.">
            {weekBefore(past((c) => c.figures.confirmed))}
          </span>
        }
        open={
          counts.figures.confirmed + counts.figures.unconfirmed ? anchor("#new-figures") : undefined
        }
      />
      <EventsTile week={week} now={now} />
      <Tile
        icon={ScanLine}
        label="Reported systems"
        value={count(counts.systems)}
        note={`in ${count(counts.posts)} reports from ${count(counts.outlets)} outlets`}
        before={weekBefore(past((c) => c.systems))}
        open={
          counts.systems
            ? (content) => (
                <Link to="/catalog" search={{ sort: "reported" }} className={tileClass}>
                  {content}
                </Link>
              )
            : undefined
        }
      />
      <Tile
        icon={Box}
        label="New systems"
        value={count(newSystems.count)}
        note={`${count(newSystems.withMaker)} with a known maker`}
        before={weekBefore(newSystems.before)}
        open={newSystems.count ? anchor("#new-systems") : undefined}
      />
    </div>
  );
}
