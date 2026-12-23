import { History } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { SystemEventMap } from "./system-event-map";
import { useRemovedImages } from "./use-removed-images";
import { SectionLink } from "./dossier-navigation";
import { postedAt } from "@/entities/dispatch/post-time";
import { countryName } from "@/entities/normalization/country";
import { isNotASighting } from "@/entities/media/gallery";
import { isEvidence, type MediaAsset } from "@/entities/media/types";
import {
  eventRows,
  firstRows,
  groupEventRows,
  isAhead,
  postCount,
  type EventGroup,
  type EventRow,
} from "@/entities/drone/event-rows";
import { publishedOn, reportedOn, sourceUrl } from "@/entities/drone/reported-events";
import type { ReportedEvent, ReportedEventKind, ReportedEventSource } from "@/entities/drone/types";
import { useDispatches } from "@/shared/infra/use-services";
import { CompactGroup, CompactList } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import { DisclosureChevron } from "@/shared/ui/disclosure-row";
import {
  EVENT_KIND_ICON,
  EVENT_KIND_LABEL,
  dayText,
  eventWording,
  periodText,
} from "@/shared/ui/event-labels";
import { ExternalSourceLink } from "@/shared/ui/links";
import {
  MediaLightbox,
  Thumb,
  useImageBlur,
  useMediaAssets,
  type LightboxItem,
} from "@/shared/ui/media";
import { Btn, EmptyNote, Panel, Segmented } from "@/shared/ui/primitives";
import { Timeline, TimelineNode } from "@/shared/ui/timeline";

/** Rows shown before "Show more", and the length from which a list is grouped by day and filtered. */
const SHOWN = 12;
const PREVIEW = 3;

type KindFilter = ReportedEventKind | "all";

/**
 * Where and when the system was seen, used, shot down, delivered or unveiled, along a rail, newest
 * first. The report's own words are the row. What holds for every event is said once in the
 * header; a row speaks up when more than one outlet stands behind it. The preview has no such
 * header, so there every row says how many.
 */
export function EventsPanel({
  events,
  preview = false,
  systemId,
}: {
  events: readonly ReportedEvent[] | undefined;
  preview?: boolean;
  /** With it, the events that have a place are shown on a map above the list. */
  systemId?: string;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = useMemo(() => eventRows(events ?? []), [events]);
  const [kind, setKind] = useState<KindFilter>("all");
  const [showAll, setShowAll] = useState(false);

  const long = !preview && rows.length > SHOWN;
  const kinds = useMemo(() => {
    const n = new Map<ReportedEventKind, number>();
    for (const r of rows) n.set(r.event.kind, (n.get(r.event.kind) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  // Re-reading a post can take the last event of a kind away while it is chosen.
  const chosen = long && kinds.some(([k]) => k === kind) ? kind : "all";
  const matching = useMemo(
    () => (chosen === "all" ? rows : rows.filter((r) => r.event.kind === chosen)),
    [rows, chosen],
  );
  const groups = useMemo((): EventGroup[] => {
    if (preview) {
      // "Recent" is what has happened; what lies ahead only fills up a short list.
      const past = matching.filter((r) => !isAhead(r.event, today));
      const ahead = matching.filter((r) => isAhead(r.event, today));
      const shown = [...past, ...ahead].slice(0, PREVIEW);
      return [{ kind: "period", period: "", rows: shown, total: shown.length }];
    }
    const all = groupEventRows(matching, today, long ? "day" : "month");
    return long && !showAll ? firstRows(all, SHOWN) : all;
  }, [matching, preview, long, showAll, today]);
  const hiddenRows = preview ? 0 : matching.length - groups.reduce((n, g) => n + g.rows.length, 0);

  const dispatches = useDispatches();
  const { hidden, onRemoved } = useRemovedImages();
  const [blur] = useImageBlur();
  const [open, setOpen] = useState<LightboxItem | null>(null);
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
  // One post often states several events: its picture stands at the first of them only. An event of
  // several posts shows theirs when it is opened.
  const pictures = useMemo(() => {
    const used = new Set<string>();
    const out = new Map<string, LightboxItem>();
    for (const { event, posts, passages } of groups.flatMap((g) => g.rows)) {
      const pic = posts === 1 ? pictureOf(passages[0]!.sourceId) : undefined;
      if (!pic || used.has(pic.media.asset!)) continue;
      used.add(pic.media.asset!);
      out.set(event.id, pic);
    }
    return out;
  }, [groups, pictureOf]);
  const assetIds = useMemo(
    () =>
      groups
        .flatMap((g) => g.rows)
        .flatMap((r) => r.passages.map((s) => pictureOf(s.sourceId)?.media.asset ?? ""))
        .filter(Boolean),
    [groups, pictureOf],
  );
  const assets = useMediaAssets(assetIds);

  if (preview && !rows.length) return null;
  const summary = (
    <span className="text-[13px] text-muted-foreground">{summaryText(rows, long)}</span>
  );
  return (
    <Panel
      id={preview ? "recent-events" : "events"}
      icon={History}
      title={preview ? "Recent events" : "Reported events"}
      contentClassName={rows.length ? "@container p-0" : undefined}
      right={
        preview ? (
          <SectionLink id="events">View timeline</SectionLink>
        ) : long && kinds.length > 1 ? (
          <Segmented<KindFilter>
            label="Kind of event"
            value={chosen}
            onChange={(k) => {
              setKind(k);
              setShowAll(false);
            }}
            options={[["all", rows.length] as const, ...kinds].map(([k, n]) => ({
              value: k,
              label: (
                <>
                  {k === "all" ? "All" : EVENT_KIND_LABEL[k]}
                  <span className="text-xs text-muted-foreground tabular-nums">{n}</span>
                </>
              ),
            }))}
          />
        ) : (
          rows.length > 0 && !long && summary
        )
      }
    >
      {rows.length ? (
        <>
          {systemId && <SystemEventMap systemId={systemId} />}
          {long && <p className="px-(--panel-pad) py-2.5">{summary}</p>}
          <CompactList className="pb-0">
            {groups.map((g) => {
              const items = (
                <Timeline>
                  {g.rows.map((row) => {
                    const pic = pictures.get(row.event.id);
                    return (
                      <EventItem
                        key={row.event.id}
                        row={row}
                        countOutlets={preview}
                        pending={isAhead(row.event, today) || !row.event.date}
                        reserve={pictures.size > 0}
                        picture={
                          pic && (
                            <EventPicture
                              pic={pic}
                              blur={blur}
                              asset={assets.get(pic.media.asset!)}
                              onOpen={setOpen}
                              size="h-36 w-full rounded-md @2xl:h-16 @2xl:w-24"
                            />
                          )
                        }
                        passagePicture={(s) => {
                          const own = pictureOf(s.sourceId);
                          return (
                            own && (
                              <EventPicture
                                pic={own}
                                blur={blur}
                                asset={assets.get(own.media.asset!)}
                                onOpen={setOpen}
                                size="h-12 w-12"
                              />
                            )
                          );
                        }}
                      />
                    );
                  })}
                </Timeline>
              );
              if (preview) return <li key="preview">{items}</li>;
              return (
                <CompactGroup
                  key={`${g.kind}|${g.period}`}
                  title={
                    g.kind === "ahead"
                      ? "Ahead"
                      : g.kind === "undated"
                        ? "Date not stated"
                        : periodText(g.period)
                  }
                  count={g.total}
                  meta={g.kind === "ahead" ? `after today, ${dayText(today)}` : undefined}
                >
                  <li>{items}</li>
                </CompactGroup>
              );
            })}
          </CompactList>
          {hiddenRows > 0 && (
            <div className="border-t border-border px-2 py-2">
              <Btn
                variant="quiet"
                className="text-primary hover:text-primary"
                onClick={() => setShowAll(true)}
              >
                Show {hiddenRows} more {hiddenRows === 1 ? "event" : "events"}
              </Btn>
            </div>
          )}
        </>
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

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What the list rests on, and what holds for every row of it. */
function summaryText(rows: readonly EventRow[], long: boolean): string {
  const several = rows.filter((r) => r.outlets > 1).length;
  const undated = rows.filter((r) => !r.event.date).length;
  return [
    `${plural(rows.length, "event")} from ${plural(postCount(rows), "report")}.`,
    several
      ? `${several} ${several === 1 ? "has" : "have"} more than one outlet.`
      : `${rows.length === 1 ? "It" : "Each"} rests on one outlet.`,
    long &&
      undated > 0 &&
      `${undated} ${undated === 1 ? "states no date and sits on the day it was" : "state no date and sit on the day they were"} reported.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function EventPicture({
  pic,
  blur,
  asset,
  onOpen,
  size,
}: {
  pic: LightboxItem;
  blur: boolean;
  asset: MediaAsset | undefined;
  onOpen: (pic: LightboxItem) => void;
  size: string;
}) {
  return (
    <div className="shrink-0">
      <Thumb
        m={pic.media}
        sourceName={pic.sourceName}
        blur={blur}
        asset={asset}
        size={size}
        onOpen={() => onOpen(pic)}
      />
      {isNotASighting(asset) && (
        <p className="text-xs text-warning @2xl:max-w-24">render or graphic, not a sighting</p>
      )}
    </div>
  );
}

/** The outlet, linked to the post, and the day it was published, or read when it states none. */
function PassageSource({ s }: { s: ReportedEventSource }) {
  const url = sourceUrl(s.source);
  const outlet = s.source.split(" · ")[0];
  const published = publishedOn(s);
  const day = published || reportedOn(s);
  return (
    <>
      {url ? (
        <ExternalSourceLink href={url}>{outlet}</ExternalSourceLink>
      ) : (
        <span className="min-w-0 truncate">{outlet}</span>
      )}
      {day && (
        <span className="text-muted-foreground">
          {published ? "" : "read "}
          {dayText(day)}
        </span>
      )}
    </>
  );
}

function EventItem({
  row: { event, passages, posts, outlets },
  pending,
  reserve,
  picture,
  passagePicture,
  countOutlets,
}: {
  row: EventRow;
  /** Say how many outlets report it, also when it is one. */
  countOutlets: boolean;
  /** Not known to have happened on a day: it lies ahead, or states no date. */
  pending: boolean;
  /** Keep the picture's column, so the sources line up down the list. */
  reserve: boolean;
  picture: ReactNode;
  passagePicture: (s: ReportedEventSource) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const lead = passages[0]!;
  const wording = eventWording(event);
  return (
    <li className="group/item grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 px-(--panel-pad) @2xl:grid-cols-[6.5rem_1.5rem_minmax(0,1fr)]">
      <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-baseline gap-x-2 pt-2 @2xl:col-start-1 @2xl:block @2xl:pb-4">
        <p
          className={
            event.date
              ? "font-mono text-xs leading-6"
              : "font-mono text-xs leading-6 text-muted-foreground"
          }
          title={event.dateLabel}
        >
          {event.date ? dayText(event.date) : "Not dated"}
        </p>
        {wording && <p className="text-xs wrap-anywhere text-muted-foreground">{wording}</p>}
      </div>
      <TimelineNode
        icon={EVENT_KIND_ICON[event.kind]}
        pending={pending}
        className="col-start-1 row-span-2 row-start-1 @2xl:col-start-2 @2xl:row-span-1"
      />
      <div className="col-start-2 row-start-2 flex min-w-0 flex-col gap-x-6 gap-y-2 pb-4 @2xl:col-start-3 @2xl:row-start-1 @2xl:flex-row @2xl:pt-2">
        <div className="min-w-0 flex-1">
          <p className="max-w-[76ch] text-[15px] leading-6 text-pretty">“{lead.evidence}”</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] text-muted-foreground">
            <span>{EVENT_KIND_LABEL[event.kind]}</span>
            {(event.place || event.country) && (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                {event.country && <CountryFlag code={event.country} />}
                {event.place ?? <span aria-hidden>{countryName(event.country!)}</span>}
              </span>
            )}
          </p>
          {passages.length > 1 && (
            <Btn
              size="sm"
              variant="quiet"
              className="-ml-2.5 mt-1 text-primary hover:text-primary"
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              <DisclosureChevron open={open} />
              {posts > 1 ? `${posts} reports` : `${passages.length} passages in the report`}
            </Btn>
          )}
          {open && (
            <ul className="mt-1.5 space-y-2.5 pl-6">
              {passages.map((s, i) => (
                <li key={i} className="flex min-w-0 gap-2.5 text-[13px]">
                  {posts > 1 && passagePicture(s)}
                  <div className="min-w-0">
                    <p className="text-muted-foreground">“{s.evidence}”</p>
                    <p className="flex min-w-0 flex-wrap gap-x-2.5">
                      <PassageSource s={s} />
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap gap-x-2.5 text-[13px] @2xl:w-46 @2xl:shrink-0 @2xl:flex-col @2xl:pt-0.5">
          <PassageSource s={lead} />
          {(countOutlets || outlets > 1) && <span>{plural(outlets, "outlet")}</span>}
        </div>
        {picture ? (
          <div className="order-first mt-1 @2xl:order-none @2xl:mt-0">{picture}</div>
        ) : (
          reserve && <div aria-hidden className="hidden w-24 shrink-0 @2xl:block" />
        )}
      </div>
    </li>
  );
}
