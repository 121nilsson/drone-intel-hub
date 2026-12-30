import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { sourceUrl } from "@/entities/drone/reported-events";
import type { Incident, IncidentReport, IncidentSystem } from "@/entities/incident/types";
import { cn } from "@/lib/utils";
import { useDispatches } from "@/shared/infra/use-services";
import { CountryFlag } from "@/shared/ui/country-badge";
import { regionWords } from "@/entities/incident/place-words";
import {
  EVENT_KIND_LABEL,
  UNPLACED_LABEL,
  WEAPON_LABEL,
  dayText,
  eventWording,
  incidentDateText,
  incidentPlaceText,
  incidentPlaceWording,
  outletsText,
} from "@/shared/ui/event-labels";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { KindSymbol } from "@/shared/ui/map/kind-symbol";
import { Tag } from "@/shared/ui/primitives";
import { RowToggle } from "@/shared/ui/row-toggle";
import { countryOf, rowId } from "./filter";

/** The extraction is a model too, so this says which reader it was, not that a model read it. */
const EVENT_READER = "Found by the event reader, a model pass that looks only for events";

const NOT_FOUND =
  "The event reader has read these posts and found no such event there. It is kept because it has a place and the reader can miss one.";

const ROLE_LABEL = { hit: "Hit:", shot_down: "Shot down:" } as const;
/** What was hit or shot down first; the others were used, or only named. */
const targetsFirst = (systems: readonly IncidentSystem[]) =>
  [...systems].sort((a, b) => Number(!!b.role) - Number(!!a.role));

/** One incident; it opens to what each source wrote. */
export function IncidentRow({
  incident: i,
  open,
  onToggle,
  reason = true,
}: {
  incident: Incident;
  open: boolean;
  onToggle: () => void;
  /** Say why it is not on the map; not needed under a heading that does. */
  reason?: boolean;
}) {
  const id = useId();
  const place = incidentPlaceText(i);
  const kind = EVENT_KIND_LABEL[i.kind];
  const country = countryOf(i);
  // A town alone is easy to mistake for its namesake: the region says which.
  const region =
    i.place?.regionName && i.place.precision !== "region" && i.place.regionName !== i.place.name
      ? regionWords(i.place.regionName)
      : "";
  const wording = eventWording(i);
  const placeWording = incidentPlaceWording(i);
  const byReader = i.reports.every((r) => r.readBy === "incident_reader");
  return (
    <li
      id={rowId(i.id)}
      className={cn(
        "min-w-0 scroll-mt-24 border-b border-border last:border-b-0",
        open && "bg-secondary/40",
      )}
    >
      <div className="relative flex min-w-0 gap-3 px-(--panel-pad) py-2.5 transition-colors hover:bg-secondary/40">
        <KindSymbol kind={i.kind} className="mt-[5px]" />
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 sm:flex-nowrap">
            <p className="min-w-0 leading-6">
              <span className="font-semibold">{kind}</span>
              <span className="text-muted-foreground"> · </span>
              {country && (
                <>
                  <CountryFlag code={country} />{" "}
                </>
              )}
              <span className={i.place ? undefined : "text-muted-foreground"}>{place}</span>
              {region && <span className="text-muted-foreground">, {region}</span>}
              {placeWording && <span className="text-muted-foreground"> (“{placeWording}”)</span>}
            </p>
            <p
              className={cn(
                "text-xs whitespace-nowrap sm:ml-auto",
                !i.date && "text-muted-foreground",
              )}
            >
              {incidentDateText(i)}
            </p>
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{i.weapons.map((w) => WEAPON_LABEL[w]).join(", ")}</span>
            <span>{outletsText(i.outlets)}</span>
            {targetsFirst(i.systems).map((s) => {
              const chip = (
                <SystemChip key={s.id} id={s.id} name={s.name} className="relative z-10" />
              );
              return s.role ? (
                <span key={s.id} className="inline-flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 text-foreground">{ROLE_LABEL[s.role]}</span>
                  {chip}
                </span>
              ) : (
                chip
              );
            })}
            {!i.systems.length && (
              <span title={byReader ? EVENT_READER : undefined}>no system linked</span>
            )}
            {i.readerFoundNone && (
              <Tag tone="warning" title={NOT_FOUND}>
                not found by the event reader
              </Tag>
            )}
            {reason && i.unplaced && (
              <span>Not on the map: {lower(UNPLACED_LABEL[i.unplaced])}</span>
            )}
          </div>
          {!open && i.reports[0] && (
            <div className="mt-1 flex min-w-0 flex-col gap-x-3 text-[13px] text-muted-foreground sm:flex-row sm:items-baseline">
              <p className="line-clamp-2 min-w-0 sm:line-clamp-1">“{i.reports[0].quote}”</p>
              <Outlet
                source={i.reports[0].source}
                className="relative z-10 text-xs sm:max-w-40 sm:shrink-0"
              />
            </div>
          )}
        </div>
        <RowToggle
          open={open}
          onToggle={onToggle}
          controls={id}
          label={`${kind}, ${place}, ${incidentDateText(i)}: what the sources wrote`}
          className="mt-1"
        />
      </div>
      {open && (
        <div
          id={id}
          className="space-y-3 px-(--panel-pad) pt-1 pb-3.5 pl-[calc(var(--panel-pad)+26px)]"
        >
          {wording && (
            <p className="text-xs text-muted-foreground">Date in the report: “{wording}”</p>
          )}
          <ul className="space-y-3">
            {i.reports.map((r, n) => (
              <Report key={`${r.postId ?? r.source}-${n}`} r={r} />
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Who wrote it, linked to the post when it has a web address. */
function Outlet({ source, className }: { source: string; className?: string }) {
  const url = sourceUrl(source);
  const outlet = source.split(" · ")[0] || "Unnamed source";
  return url ? (
    <ExternalSourceLink href={url} className={className}>
      {outlet}
    </ExternalSourceLink>
  ) : (
    <span className={cn("min-w-0 truncate", className)}>{outlet}</span>
  );
}

function Report({ r }: { r: IncidentReport }) {
  // The feed holds the newest posts only; an older one is not there to open.
  const inFeed = useDispatches().some((d) => d.id === r.postId);
  return (
    <li className="min-w-0 border-l-2 border-input pl-3 text-sm">
      <p className="max-w-[76ch] leading-6 text-pretty [overflow-wrap:anywhere]">“{r.quote}”</p>
      <p className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <Outlet source={r.source} />
        {r.reportedOn && <span>{dayText(r.reportedOn)}</span>}
        {r.postId && inFeed && (
          <Link
            to="/dispatches"
            search={{ q: r.postId }}
            className="font-medium text-primary underline-offset-[3px] hover:underline"
          >
            Open in feed
          </Link>
        )}
        {r.readBy === "incident_reader" && (
          <span title={EVENT_READER}>found by the event reader</span>
        )}
      </p>
    </li>
  );
}
