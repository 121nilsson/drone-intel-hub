import { useMemo } from "react";
import { independentOutlets, sourceUrl, timeline } from "@/entities/drone/reported-events";
import type { ReportedEvent } from "@/entities/drone/types";
import { CountryBadge } from "@/shared/ui/country-badge";
import { ExternalSourceLink } from "@/shared/ui/links";
import { EVENT_KIND_LABEL, eventDateText } from "@/shared/ui/event-labels";
import { EmptyNote, Panel, Tag } from "@/shared/ui/primitives";

/**
 * Where and when the system was seen, used, shot down, captured or unveiled, newest first. An event
 * reported by one outlet is shown and says so; the number beside it is how many independent
 * outlets stand behind it.
 */

export function EventsPanel({ events }: { events: readonly ReportedEvent[] | undefined }) {
  const rows = useMemo(() => timeline(events ?? []), [events]);
  return (
    <Panel id="events" title="Reported events" className="scroll-mt-28">
      {rows.length ? (
        <ul className="space-y-3 text-sm">
          {rows.map((e) => {
            const outlets = independentOutlets(e);
            return (
              <li key={e.id} className="border-b border-border pb-3 last:border-0 last:pb-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Tag>{EVENT_KIND_LABEL[e.kind]}</Tag>
                  <span className="font-mono text-xs">{eventDateText(e)}</span>
                  {e.dateLabel && e.date !== e.dateLabel && (
                    <span className="text-xs text-muted-foreground">“{e.dateLabel}”</span>
                  )}
                  {e.place && <span>{e.place}</span>}
                  {e.country && <CountryBadge code={e.country} />}
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {outlets === 1 ? "single source" : `${outlets} outlets`}
                  </span>
                </p>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-muted-foreground">
                    {e.sources.length} {e.sources.length === 1 ? "report" : "reports"}
                  </summary>
                  <ul className="mt-1 space-y-1.5">
                    {e.sources.map((s, i) => {
                      const url = sourceUrl(s.source);
                      const outlet = s.source.split(" · ")[0];
                      return (
                        <li key={`${s.sourceId ?? s.source}-${i}`}>
                          <p className="text-xs italic text-muted-foreground">“{s.evidence}”</p>
                          <p className="font-mono text-xs text-muted-foreground">
                            {url ? (
                              <ExternalSourceLink href={url}>{outlet}</ExternalSourceLink>
                            ) : (
                              outlet
                            )}
                            {s.publishedAt ? ` · ${s.publishedAt.slice(0, 10)}` : ""}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyNote>No sightings, strikes or other events reported.</EmptyNote>
      )}
    </Panel>
  );
}
