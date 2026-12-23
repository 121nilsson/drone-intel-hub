import { Link } from "@tanstack/react-router";
import { ExternalSourceLink, SystemChip, chipLinkClass } from "@/shared/ui/links";
import { cn } from "@/lib/utils";
import { useServerFn } from "@tanstack/react-start";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { postTime, postedAt } from "@/entities/dispatch/post-time";
import { storedImages } from "@/entities/media/gallery";
import type { MediaAsset } from "@/entities/media/types";
import {
  ImageBlurToggle,
  MediaLightbox,
  MediaThumbs,
  useImageBlur,
  useMediaAssets,
  type LightboxItem,
} from "@/shared/ui/media";
import {
  useDispatches,
  useDrones,
  useProcurementList,
  useServices,
  useSources,
  useAttached,
} from "@/shared/infra/use-services";
import type { DetectedLanguage } from "@/entities/normalization/language";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import type { SourcePostCount } from "@/shared/contracts/store";
import type { Incident } from "@/entities/incident/types";
import { useIncidents } from "@/shared/infra/incidents/use-incidents";
import { EVENT_KIND_LABEL, dayText, incidentPlaceText } from "@/shared/ui/event-labels";
import { getSyncState } from "@/shared/infra/sources/source-sync.functions";
import { fetchDispatchCounts, fetchPostsBySource } from "@/shared/infra/storage/store.functions";
import type { Drone } from "@/entities/drone/types";
import { linkedSystems, systemsById } from "@/features/dispatches/linked-systems";
import { alsoInText, duplicatesOf, foldDuplicates } from "@/features/dispatches/duplicates";
import { loadedRows, tabCounts } from "@/features/dispatches/feed-counts";
import {
  matchesGave,
  postGave,
  resultLine,
  resultsByPost,
  type PostGave,
} from "@/features/dispatches/post-results";
import { sourceStance } from "@/features/dispatches/source-stance";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { savedPostsLine, type ArchiveCounts } from "@/features/dispatches/saved-posts-line";
import { Input, Select } from "@/shared/ui/fields";
import { FilterChip } from "@/shared/ui/filters";
import { ExpandableText } from "@/shared/ui/expandable-text";
import { Btn, Loading, PageTitle, Panel, Tag, Card } from "@/shared/ui/primitives";
import { formatProviderError, requeueFailed } from "@/shared/infra/ingest/auto-ingest";
import { useRelatedIntel, RelatedInlineToast } from "@/shared/ui/intel-graph";
import { TranslateButton } from "@/shared/ui/translate-button";
import {
  DISPATCH_FILTERS,
  FEED_LANGUAGES,
  FILTER_LABEL,
  GAVE,
  PERIODS,
  countFlagged,
  fromFeedParams,
  incidentsByPost,
  isFlaggedPost,
  toFeedSearch,
  type FeedState,
  type Gave,
} from "@/features/dispatches/filters";

const LANGUAGE_LABEL: Record<DetectedLanguage, string> = {
  en: "English",
  uk: "Ukrainian",
  ru: "Russian",
  unknown: "Other or unclear",
};
const GAVE_LABEL: Record<Gave, string> = {
  figure: "Gave a figure",
  event: "Gave an event",
  nothing: "Gave nothing",
};
const DAY_MS = 86_400_000;

// Read once per post: a filter asks for every loaded post on every change.
const languages = new WeakMap<RawDispatch, DetectedLanguage>();
function languageOf(d: RawDispatch): DetectedLanguage {
  let l = languages.get(d);
  if (!l) languages.set(d, (l = detectLanguagePreD0(d.text)));
  return l;
}

import type { RawDispatch } from "@/entities/dispatch/types";
import { isSuspectPost } from "@/entities/dispatch/injection-scan";
import { clearInjectionFlag } from "@/shared/infra/ingest/injection-review";

function AnalysisDetail({ d }: { d: RawDispatch }) {
  const [open, setOpen] = useState(false);
  const items: { k: string; v: string }[] = [];
  if (d.analysis) {
    const a = d.analysis;
    if (a.engine) items.push({ k: "engine", v: String(a.engine) });
    if (a.model) items.push({ k: "model", v: String(a.model) });
    if (a.promptVersion) items.push({ k: "prompt", v: String(a.promptVersion) });
    if (a.schemaVersion !== undefined) items.push({ k: "schema", v: String(a.schemaVersion) });
    if (a.analyzedAt) items.push({ k: "analyzedAt", v: String(a.analyzedAt) });
    if (a.escalationReasons?.length)
      items.push({ k: "escalation", v: a.escalationReasons.join(", ") });
  }
  if (d.attempts !== undefined) items.push({ k: "attempts", v: String(d.attempts) });
  if (d.pipelineVersion) items.push({ k: "pipeline", v: String(d.pipelineVersion) });
  if (d.outcome) items.push({ k: "outcome", v: String(d.outcome) });
  if (d.error) items.push({ k: "error", v: String(d.error) });
  if (items.length === 0) return null;
  return (
    <div className="mt-2 min-w-0">
      <Btn
        size="sm"
        variant="quiet"
        className="-ml-2"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide analysis" : "Show analysis"}
      </Btn>
      {open && (
        <div className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-l-2 border-primary/30 pl-3 font-mono text-[11px] text-muted-foreground">
          {items.map((it) => (
            <div key={it.k} className="contents">
              <div>{it.k}:</div>
              <div className="break-all">{it.v}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The post whose pictures a row shows: its own, or the canonical post's for a duplicate stub. */
function pictureSource(d: RawDispatch, byId: Map<string, RawDispatch>): RawDispatch {
  if (storedImages(d).length > 0 || d.status !== "duplicate" || !d.duplicateOf) return d;
  const canonical = byId.get(d.duplicateOf);
  return canonical && storedImages(canonical).length > 0 ? canonical : d;
}

/** The widest period the Events page has, so every incident a loaded post can belong to is known. */
const EVENT_DAYS = 90;
/** One post can list a dozen strikes; the rest are a click away. */
const EVENT_TAGS = 3;

/** What the post reports, linked to the event on the Events page. */
function EventTags({ incidents }: { incidents: readonly Incident[] }) {
  const more = incidents.length - EVENT_TAGS;
  return (
    <>
      {incidents.slice(0, EVENT_TAGS).map((i) => (
        <Link
          key={i.id}
          to="/events"
          search={{ days: EVENT_DAYS, incident: i.id }}
          className={cn(chipLinkClass, "border-info/25 bg-info/10 text-info")}
        >
          <span className="truncate">
            event: {EVENT_KIND_LABEL[i.kind].toLowerCase()}
            {(i.place || i.placeText || i.country) && `, ${incidentPlaceText(i)}`}
          </span>
        </Link>
      ))}
      {more > 0 && <span className="self-center text-muted-foreground">and {more} more</span>}
    </>
  );
}

/** The outlets that carried the same story, folded under the post it was first read from. */
function AlsoIn({ original, copies }: { original: RawDispatch; copies: readonly RawDispatch[] }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      size="sm"
      className="mt-3"
      title={alsoInText(original, copies)}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <ul className="space-y-1.5 text-xs">
        {copies.map((c) => (
          <li key={c.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <ExternalSourceLink href={c.url}>{c.sourceName}</ExternalSourceLink>
            <span className="text-muted-foreground">{new Date(postTime(c)).toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </DisclosureRow>
  );
}

const DispatchItem = memo(function DispatchItem({
  d,
  gave,
  stance,
  copies,
  incidents,
  working,
  eventSizes,
  byId,
  systems,
  svc,
  blur,
  assets,
}: {
  d: RawDispatch;
  gave: PostGave;
  /** Whose word the source is; empty when nobody has classified it. */
  stance: string;
  copies: readonly RawDispatch[] | undefined;
  incidents: readonly Incident[] | undefined;
  working: boolean;
  eventSizes: Map<string, number>;
  byId: Map<string, RawDispatch>;
  systems: ReadonlyMap<string, Drone>;
  svc: ReturnType<typeof useServices>;
  blur: boolean;
  assets: ReadonlyMap<string, MediaAsset>;
}) {
  const relatedIntel = useRelatedIntel(d.id);
  const pics = pictureSource(d, byId);
  const linked = linkedSystems(d.droneIds, systems);
  const language = languageOf(d);
  const [open, setOpen] = useState<number | null>(null);
  const lightboxItems: LightboxItem[] = storedImages(pics).map((media) => ({
    media,
    dispatchId: pics.id,
    sourceName: pics.sourceName,
    at: postedAt(pics),
    postUrl: pics.url,
  }));

  return (
    <Card as="li" key={d.id} className="p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
        <Tag
          tone={d.status === "processed" ? "primary" : d.status === "failed" ? "danger" : "default"}
        >
          {FILTER_LABEL[d.status]}
        </Tag>
        {working && <Tag tone="primary">working</Tag>}
        {d.mediaLed && <Tag tone="accent">Media-led</Tag>}
        {isSuspectPost(d) && (
          <Tag
            tone="warning"
            title="The text reads like an instruction to an AI model. The post is still analysed and shown, but its claims do not get the second reader's vote and do not count as an independent witness."
          >
            instruction-like text
          </Tag>
        )}
        {d.eventId && (eventSizes.get(d.eventId) ?? 0) > 1 && (
          <Tag
            tone="accent"
            title={`Correlated with ${(eventSizes.get(d.eventId) ?? 1) - 1} other post(s) about the same event`}
          >
            event · {eventSizes.get(d.eventId)} posts
          </Tag>
        )}
        <span className="font-medium text-foreground">{d.sourceName}</span>
        {stance && <span>{stance}</span>}
        <span>{new Date(postTime(d)).toLocaleString()}</span>
        {d.text && language !== "unknown" && <span>in {LANGUAGE_LABEL[language]}</span>}
      </div>
      {d.status === "processed" && (
        <p className="mt-2 text-sm font-medium text-foreground tabular-nums">{resultLine(gave)}</p>
      )}
      {(linked.length > 0 ||
        incidents ||
        d.outcome === "queued" ||
        (d.status === "duplicate" && d.duplicateOf)) && (
        <div className="mt-2 flex flex-wrap gap-2 font-mono text-xs">
          {linked.map((s) => (
            <SystemChip key={s.id} id={s.id} name={s.name} />
          ))}
          {incidents && <EventTags incidents={incidents} />}
          {d.outcome === "queued" && (
            <Link
              to="/intake"
              className={cn(chipLinkClass, "border-accent/25 bg-accent/10 text-accent")}
            >
              In intake queue
            </Link>
          )}
          {d.status === "duplicate" && d.duplicateOf && (
            <span className="text-accent">
              Duplicate of {byId.get(d.duplicateOf)?.sourceName ?? d.duplicateOf}
            </span>
          )}
        </div>
      )}
      {isSuspectPost(d) && (
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
          Matched: {d.injectionSuspect!.patterns.join(" · ")}
        </p>
      )}
      {pics.media && (
        <MediaThumbs
          media={pics.media}
          blur={blur}
          assets={assets}
          sourceName={pics.sourceName}
          onOpen={setOpen}
        />
      )}
      {open !== null && (
        <MediaLightbox
          items={lightboxItems}
          index={open}
          onClose={() => setOpen(null)}
          assets={assets}
          blur={blur}
        />
      )}
      {d.text && (
        <ExpandableText text={d.text} className="mt-2 text-sm leading-relaxed" clamp={4} />
      )}
      {d.error && (
        <p className="mt-2 font-mono text-[11px] text-destructive">
          {formatProviderError(d.error)}
        </p>
      )}
      {copies && <AlsoIn original={d} copies={copies} />}
      <AnalysisDetail d={d} />
      {relatedIntel && relatedIntel.edges.length > 0 && (
        <RelatedInlineToast edges={relatedIntel.edges} sourceLabel={d.sourceName} maxVisible={2} />
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {d.text && <TranslateButton text={d.text} />}
        {isSuspectPost(d) && (
          <Btn variant="ghost" onClick={() => clearInjectionFlag(svc, d.id)}>
            Not an injection: clear flag
          </Btn>
        )}
        {d.status === "failed" && d.text && (
          <Btn variant="ghost" onClick={() => requeueFailed(svc.dispatches, [d.id])}>
            Retry
          </Btn>
        )}
        <ExternalSourceLink href={d.url} className="font-mono text-xs">
          Open original
        </ExternalSourceLink>
      </div>
    </Card>
  );
});

export function DispatchesPage({
  url,
  setUrl,
}: {
  url: Record<string, string>;
  setUrl: (next: Record<string, string>) => void;
}) {
  const svc = useServices();
  const attached = useAttached();
  const dispatches = useDispatches();
  const drones = useDrones();
  const sources = useSources();
  const stateFn = useServerFn(getSyncState);
  const state = useMemo(() => fromFeedParams(url), [url]);
  const { q, status, sourceId, flagged, language, period, gave: wanted } = state;
  const procurements = useProcurementList();
  const reported = useIncidents(EVENT_DAYS);
  const ofPost = useMemo(() => incidentsByPost(reported.data?.incidents ?? []), [reported.data]);
  const show = (next: FeedState) => {
    setUrl(toFeedSearch(next));
    setLimit(20);
  };
  const { day: _day, ...anyDay } = state;
  const { language: _language, ...anyLanguage } = state;
  const { period: _period, ...anyPeriod } = state;
  const { gave: _gave, ...anyResult } = state;
  const [limit, setLimit] = useState(20);
  const [workingId, setWorkingId] = useState<string>();
  const [archive, setArchive] = useState<ArchiveCounts | null>(null);
  // Undefined until the server has answered, null where it cannot count.
  const [bySource, setBySource] = useState<SourcePostCount[] | null>();

  useEffect(() => {
    let stop = false;
    const tick = () =>
      stateFn()
        .then(({ progress }) => {
          if (!stop) setWorkingId(progress?.phase === "analysing" ? progress.currentId : undefined);
        })
        .catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [stateFn]);

  // Archive totals refresh slower than the sync poll: they are a database count, and their only
  // honest changes come from ingestion or analysis. A failing count keeps the last numbers and
  // is reported, never silently substituted with fibbed figures.
  useEffect(() => {
    let stop = false;
    const failed = (e: unknown) => console.error("[dispatches] archive counts unavailable", e);
    const load = () => {
      fetchDispatchCounts()
        .then((c) => !stop && setArchive(c))
        .catch(failed);
      fetchPostsBySource()
        .then((rows) => !stop && setBySource(rows))
        .catch((e) => {
          failed(e);
          if (!stop) setBySource((known) => known ?? null);
        });
    };
    load();
    const id = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  const flaggedCount = useMemo(() => countFlagged(dispatches), [dispatches]);
  const counts = useMemo(
    () => (bySource === undefined ? null : tabCounts(bySource ?? loadedRows(dispatches), sourceId)),
    [bySource, dispatches, sourceId],
  );
  const waitingLoaded = useMemo(
    () => dispatches.filter((d) => d.status === "pending").length,
    [dispatches],
  );
  const oldest = useMemo(
    () => dispatches.reduce((min, d) => (d.createdAt < min ? d.createdAt : min), "9"),
    [dispatches],
  );
  const results = useMemo(() => resultsByPost(drones, procurements), [drones, procurements]);
  const stances = useMemo(() => new Map(sources.map((s) => [s.id, sourceStance(s)])), [sources]);
  const copiesOf = useMemo(() => duplicatesOf(dispatches), [dispatches]);

  // Names a post is linked under, so a search for "Geran-2" also finds the posts the pipeline
  // attached to that system by an alias or its Cyrillic name, not only those that spell it out.
  const systemNames = useMemo(
    () =>
      new Map(
        drones.map((d) => [
          d.id,
          [d.name, d.cyrillic ?? "", ...d.aliases].join(" | ").toLowerCase(),
        ]),
      ),
    [drones],
  );
  // The stored entries, not the view: a post can still carry the id of an entry merged since.
  const stored = svc.drones.list();
  const systems = useMemo(() => systemsById(stored), [stored]);
  const eventsKnown = !!reported.data;
  const gaveOf = useCallback(
    (d: RawDispatch) =>
      postGave(
        results.get(d.id),
        eventsKnown ? (ofPost.get(d.id)?.length ?? 0) : undefined,
        linkedSystems(d.droneIds, systems).length,
      ),
    [results, eventsKnown, ofPost, systems],
  );
  const [now] = useState(() => Date.now());
  const needle = useDeferredValue(q.trim().toLowerCase());
  const filtered = useMemo(() => {
    const matching = dispatches.filter(
      (d) =>
        (!state.day || d.createdAt.slice(0, 10) === state.day) &&
        (status === "all" || d.status === status) &&
        (!sourceId || d.sourceId === sourceId) &&
        (!flagged || isFlaggedPost(d)) &&
        (!language || languageOf(d) === language) &&
        (!period || now - postTime(d) < period * DAY_MS) &&
        (!wanted || matchesGave(gaveOf(d), wanted)) &&
        (!needle ||
          d.text.toLowerCase().includes(needle) ||
          d.sourceName.toLowerCase().includes(needle) ||
          // Links from the dossier and the provenance sheet search by a post's address or id.
          d.url.toLowerCase().includes(needle) ||
          d.externalId.toLowerCase().includes(needle) ||
          d.id.toLowerCase().includes(needle) ||
          linkedSystems(d.droneIds, systems).some((s) => systemNames.get(s.id)?.includes(needle))),
    );
    return foldDuplicates(matching);
  }, [
    dispatches,
    status,
    sourceId,
    flagged,
    language,
    period,
    wanted,
    gaveOf,
    now,
    needle,
    systemNames,
    systems,
    state.day,
  ]);
  const shown = useMemo(() => filtered.slice(0, limit), [filtered, limit]);
  // Kept between renders, so typing in the search box does not draw every card again.
  const gave = useMemo(() => new Map(shown.map((d) => [d.id, gaveOf(d)])), [shown, gaveOf]);
  const [blur] = useImageBlur();
  const byId = useMemo(() => new Map(dispatches.map((d) => [d.id, d])), [dispatches]);
  // One lookup for the rows on screen, not one per row.
  const shownAssetIds = useMemo(
    () => shown.flatMap((d) => storedImages(pictureSource(d, byId)).map((m) => m.asset!)),
    [shown, byId],
  );
  const mediaAssets = useMediaAssets(shownAssetIds);
  /** Posts per correlated event, so the feed can show one story carried by many outlets. */
  const eventSizes = useMemo(() => {
    const sizes = new Map<string, number>();
    for (const d of dispatches)
      if (d.eventId) sizes.set(d.eventId, (sizes.get(d.eventId) ?? 0) + 1);
    return sizes;
  }, [dispatches]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle subtitle={savedPostsLine(dispatches.length, archive, waitingLoaded)}>
          Intel feed
        </PageTitle>
        <Link to="/sources" className="text-sm font-medium text-primary hover:underline">
          Manage sources →
        </Link>
      </div>

      <div className="sticky top-(--app-header-height) z-30 space-y-2 rounded-lg border border-border bg-card p-3 shadow-xs">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap">
          {DISPATCH_FILTERS.map((k) => (
            <FilterChip
              key={k}
              pressed={status === k}
              onClick={() => show({ ...state, status: k })}
            >
              {FILTER_LABEL[k]} {counts ? counts[k].toLocaleString("en-US") : "…"}
            </FilterChip>
          ))}
          <FilterChip
            pressed={flagged}
            onClick={() => show({ ...state, status, flagged: !flagged })}
            title="Posts whose text reads like an instruction to an AI model, of those loaded here"
          >
            flagged {flaggedCount}
          </FilterChip>
          {state.day && (
            <FilterChip pressed onClick={() => show(anyDay)}>
              {state.day} UTC ×
            </FilterChip>
          )}
          <ImageBlurToggle />
        </div>
        {flagged && (
          <p className="text-xs text-muted-foreground">
            Covers the posts loaded here. Every flag is also a ledger event.
          </p>
        )}
        {reported.status === "failed" && (
          <p role="alert" className="flex flex-wrap items-center gap-x-2 text-xs text-warning">
            Which posts report an event could not be {reported.data ? "refreshed" : "loaded"}.
            <Btn variant="link" size="sm" onClick={reported.retry}>
              Try again
            </Btn>
          </p>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Input
            aria-label="Search feed text"
            placeholder="Search text…"
            className="col-span-2 sm:col-span-1"
            value={q}
            onChange={(e) => show({ ...state, q: e.target.value })}
          />
          <Select
            value={wanted ?? ""}
            onChange={(e) => {
              const gave = GAVE.find((g) => g === e.target.value);
              show(gave ? { ...state, gave } : anyResult);
            }}
            aria-label="Filter by what the post gave"
          >
            <option value="">Any result</option>
            {GAVE.map((g) => (
              <option key={g} value={g}>
                {GAVE_LABEL[g]}
              </option>
            ))}
          </Select>
          <Select
            value={period ?? ""}
            onChange={(e) => {
              const next = PERIODS.find((p) => String(p) === e.target.value);
              show(next ? { ...state, period: next } : anyPeriod);
            }}
            aria-label="Filter by period"
          >
            <option value="">All loaded posts</option>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {p === 1 ? "Last 24 hours" : `Last ${p} days`}
              </option>
            ))}
          </Select>
          <Select
            value={language ?? ""}
            onChange={(e) => {
              const next = FEED_LANGUAGES.find((l) => l === e.target.value);
              show(next ? { ...state, language: next } : anyLanguage);
            }}
            aria-label="Filter by language"
          >
            <option value="">All languages</option>
            {FEED_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABEL[l]}
              </option>
            ))}
          </Select>
          <Select
            className="sm:col-span-2"
            value={sourceId}
            onChange={(e) => show({ ...state, sourceId: e.target.value })}
            aria-label="Filter by source"
          >
            <option value="">All sources</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        {attached && dispatches.length > 0 && archive && archive.total > dispatches.length && (
          <p className="text-xs text-muted-foreground">
            {bySource
              ? "The tabs count the whole archive."
              : "The tabs count the posts loaded here: the archive could not be counted."}{" "}
            The list holds the newest {dispatches.length.toLocaleString("en-US")} posts, back to{" "}
            {dayText(oldest.slice(0, 10))}.
          </p>
        )}
      </div>

      {/* A filtered view that matches nothing is not the same situation as an empty archive. */}
      {shown.length === 0 ? (
        attached && !(wanted && !eventsKnown && reported.status === "loading") ? (
          <Panel>
            {dispatches.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing here yet.{" "}
                <Link to="/sources" className="text-primary underline">
                  Fetch some feeds
                </Link>
                .
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                No posts match the current filters.
                {(status !== "all" || Object.keys(url).some((k) => k !== "status")) && (
                  <>
                    {" "}
                    Try a{" "}
                    <Link
                      to="/dispatches"
                      search={{ status: "all" }}
                      className="text-primary underline"
                    >
                      wide-open feed
                    </Link>
                    .
                  </>
                )}
              </p>
            )}
          </Panel>
        ) : (
          <Panel>
            <Loading label="Loading feed…" />
          </Panel>
        )
      ) : (
        <ul className="space-y-3">
          {shown.map((d) => (
            <DispatchItem
              key={d.id}
              d={d}
              gave={gave.get(d.id)!}
              stance={stances.get(d.sourceId) ?? ""}
              copies={copiesOf.get(d.id)}
              incidents={ofPost.get(d.id)}
              working={workingId === d.id}
              eventSizes={eventSizes}
              byId={byId}
              systems={systems}
              svc={svc}
              blur={blur}
              assets={mediaAssets}
            />
          ))}
        </ul>
      )}
      {filtered.length > shown.length && (
        <div className="flex flex-col items-center gap-2 py-2">
          <Btn
            variant="ghost"
            className="w-full justify-center py-2.5 sm:w-auto"
            onClick={() => setLimit((n) => n + 20)}
          >
            Show {Math.min(20, filtered.length - shown.length)} more
          </Btn>
          <span className="font-mono text-xs text-muted-foreground">
            {shown.length} of {filtered.length}
          </span>
        </div>
      )}
    </div>
  );
}
