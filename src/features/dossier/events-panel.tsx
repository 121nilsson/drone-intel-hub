import { History } from "lucide-react";
import { useMemo, useState } from "react";
import { useRemovedImages } from "./use-removed-images";
import { SectionLink } from "./dossier-navigation";
import { postedAt } from "@/entities/dispatch/post-time";
import { isNotASighting } from "@/entities/media/gallery";
import { isEvidence } from "@/entities/media/types";
import { useDispatches } from "@/shared/infra/use-services";
import {
  MediaLightbox,
  Thumb,
  useImageBlur,
  useMediaAssets,
  type LightboxItem,
} from "@/shared/ui/media";
import { independentOutlets, sourceUrl, timeline } from "@/entities/drone/reported-events";
import type { ReportedEvent } from "@/entities/drone/types";
import { CountryBadge } from "@/shared/ui/country-badge";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { ExternalSourceLink } from "@/shared/ui/links";
import { EVENT_KIND_LABEL, eventDateText } from "@/shared/ui/event-labels";
import { EmptyNote, Panel, Tag } from "@/shared/ui/primitives";

/**
 * Where and when the system was seen, used, shot down, captured or unveiled, newest first. An event
 * reported by one outlet is shown and says so; the number beside it is how many independent
 * outlets stand behind it.
 */

export function EventsPanel({
  events,
  preview = false,
}: {
  events: readonly ReportedEvent[] | undefined;
  preview?: boolean;
}) {
  const rows = useMemo(() => {
    const sorted = timeline(events ?? []);
    return preview ? sorted.slice(0, 3) : sorted;
  }, [events, preview]);
  const dispatches = useDispatches();
  const { hidden, onRemoved } = useRemovedImages();
  const [blur] = useImageBlur();
  const [open, setOpen] = useState<LightboxItem | null>(null);
  const [reportsOpen, setReportsOpen] = useState<ReadonlySet<string>>(new Set());
  const toggleReports = (id: string) =>
    setReportsOpen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // The first evidence picture of each report that is a stored post.
  const pictureOf = useMemo(() => {
    const byId = new Map(dispatches.map((d) => [d.id, d]));
    return (sourceId: string | undefined): LightboxItem | undefined => {
      const d = sourceId ? byId.get(sourceId) : undefined;
      const media = d?.media?.find((m) => isEvidence(m) && !hidden.has(m.asset!));
      return d && media
        ? {
            media,
            dispatchId: d.id,
            sourceName: d.sourceName,
            at: postedAt(d),
            postUrl: d.url,
          }
        : undefined;
    };
  }, [dispatches, hidden]);
  const assetIds = useMemo(
    () =>
      rows
        .flatMap((e) => e.sources.map((s) => pictureOf(s.sourceId)?.media.asset ?? ""))
        .filter(Boolean),
    [rows, pictureOf],
  );
  const assets = useMediaAssets(assetIds);
  if (preview && !rows.length) return null;
  return (
    <Panel
      id={preview ? "recent-events" : "events"}
      icon={History}
      title={preview ? "Recent events" : "Reported events"}
      right={preview && <SectionLink id="events">View timeline</SectionLink>}
    >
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
                <DisclosureRow
                  as="div"
                  size="sm"
                  className="mt-2"
                  title={e.sources.length === 1 ? "Report" : "Reports"}
                  count={e.sources.length}
                  open={reportsOpen.has(e.id)}
                  onToggle={() => toggleReports(e.id)}
                >
                  <ul className="space-y-1.5">
                    {e.sources.map((s, i) => {
                      const url = sourceUrl(s.source);
                      const outlet = s.source.split(" · ")[0];
                      const pic = pictureOf(s.sourceId);
                      const reading = pic ? assets.get(pic.media.asset!) : undefined;
                      return (
                        <li key={`${s.sourceId ?? s.source}-${i}`} className="flex gap-2">
                          {pic && (
                            <Thumb
                              m={pic.media}
                              sourceName={pic.sourceName}
                              blur={blur}
                              asset={reading}
                              size="h-12 w-12"
                              onOpen={() => setOpen(pic)}
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs italic text-muted-foreground">“{s.evidence}”</p>
                            <p className="font-mono text-xs text-muted-foreground">
                              {url ? (
                                <ExternalSourceLink href={url}>{outlet}</ExternalSourceLink>
                              ) : (
                                outlet
                              )}
                              {s.publishedAt ? ` · ${s.publishedAt.slice(0, 10)}` : ""}
                            </p>
                            {isNotASighting(reading) && (
                              <p className="text-xs text-warning">
                                render or graphic, not a sighting
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </DisclosureRow>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyNote>No sightings, strikes or other events reported.</EmptyNote>
      )}
      {open && (
        <MediaLightbox
          items={[open]}
          onRemoved={onRemoved}
          index={0}
          onClose={() => setOpen(null)}
          assets={assets}
          blur={blur}
        />
      )}
    </Panel>
  );
}
