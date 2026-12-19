import { Link } from "@tanstack/react-router";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Box,
  CalendarDays,
  Check,
  Clock3,
  Copy,
  FileText,
  History,
  ListFilter,
  Newspaper,
  Radar,
  RefreshCw,
  ScanLine,
  Sparkles,
  CalendarRange,
  type LucideIcon,
} from "lucide-react";
import { DomainCoverage } from "./domain-coverage";
import { BriefingPanel } from "./briefing-panel";
import type { Drone } from "@/entities/drone/types";
import { CountryBadge } from "@/shared/ui/country-badge";
import { useDispatches, useDrones, useServices } from "@/shared/infra/use-services";
import { WEEK_MS, buildBriefing } from "@/features/briefing/briefing-data";
import { AutonomyPanel } from "@/features/briefing/autonomy-panel";
import { KnownAnswersLine } from "@/features/briefing/known-answers-line";
import { VerifierPathsLine } from "@/features/briefing/verifier-paths-line";
import { NewClaimsPanel } from "@/features/briefing/new-claims-panel";
import { summaryBasis } from "@/features/briefing/summary-basis";
import {
  BRIEFING_SUMMARY_TTL_MS,
  readBriefingSummaryCache,
  writeBriefingSummaryCache,
} from "@/features/briefing/briefing-summary-cache";
import {
  fetchBriefingExecutiveSummary,
  storeBriefingExecutiveSummary,
} from "@/shared/infra/briefing.functions";
import { Btn, Loading, Num, Tag, Card, EmptyNote } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useRelatedIntel, RelatedChips } from "@/shared/ui/intel-graph";
import { Collapsible } from "@/shared/ui/collapsible";
import { SummaryText } from "@/shared/ui/summary-text";
import { EVENT_KIND_LABEL, eventDateText } from "@/shared/ui/event-labels";

/** Lines of the executive summary shown before "Show more". */
const BRIEFING_LINES = 11;
const columns = "grid gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(22rem,1fr)]";

export function BriefingPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted)
    return (
      <p className="animate-pulse font-mono text-sm text-muted-foreground">Loading briefing…</p>
    );
  return <Briefing />;
}

/**
 * A count tile. With a destination it is a link and says so with an arrow; a tile whose number
 * cannot be opened as a list is plain, so nothing that looks clickable is a dead end.
 */
function Tile({
  icon: Icon,
  label,
  children,
  open,
}: {
  icon: LucideIcon;
  label: string;
  children: React.ReactNode;
  open?: ((content: React.ReactNode) => React.ReactNode) | undefined;
}) {
  const body = (
    <div className="flex items-center gap-3 p-3 sm:p-4">
      <span className="hidden size-11 shrink-0 place-items-center rounded-md bg-primary/10 text-primary sm:grid">
        <Icon aria-hidden className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-mono text-[10px] font-medium tracking-wide text-muted-foreground uppercase sm:text-2xs">
          {label}
        </p>
        <p className="mt-1 font-mono text-2xl font-semibold tracking-tight sm:text-3xl">
          {children}
        </p>
      </div>
      {open && (
        <ArrowUpRight aria-hidden className="size-4 shrink-0 self-start text-muted-foreground" />
      )}
    </div>
  );
  return (
    <Card className="rounded-lg bg-card shadow-xs" interactive={!!open}>
      {open ? open(body) : body}
    </Card>
  );
}

const tileClass =
  "block focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2";

function NewSystemItem({ d }: { d: Drone }) {
  const relatedIntel = useRelatedIntel(d.id);
  return (
    <li key={d.id}>
      <Link
        to="/systems/$id"
        params={{ id: d.id }}
        className="flex justify-between gap-2 hover:text-primary"
      >
        <span className="min-w-0 truncate">{d.name}</span>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
          {d.domain} · <CountryBadge code={d.origin} />
        </span>
      </Link>
      {relatedIntel && relatedIntel.edges.length > 0 && (
        <div className="mt-1 ml-6">
          <RelatedChips edges={relatedIntel.edges} maxChips={2} />
        </div>
      )}
    </li>
  );
}

function Briefing() {
  const drones = useDrones();
  const dispatches = useDispatches();
  const { summarizer, settings, aiConfigured, attached } = useServices();
  const [now] = useState(() => Date.now());
  // Memoised so unrelated re-renders never rebuild the context (and with it, the summary request).
  const brief = useMemo(() => buildBriefing(drones, dispatches, now), [drones, dispatches, now]);
  const { context } = brief;
  const headlineOutlets = new Set(brief.headlines.map((h) => h.outlet)).size;
  const [summary, setSummary] = useState<string | null>(
    () => readBriefingSummaryCache()?.summary ?? null,
  );
  const [summaryAt, setSummaryAt] = useState<number | null>(
    () => readBriefingSummaryCache()?.generatedAt ?? null,
  );
  const basis = useMemo(
    () => (summaryAt ? summaryBasis(summaryAt, dispatches, now) : null),
    [summaryAt, dispatches, now],
  );
  const [summaryShared, setSummaryShared] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [regenKey, setRegenKey] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const forceRegenRef = useRef(false);
  const summarizerRef = useRef(summarizer);
  summarizerRef.current = summarizer;
  // Summaries are slow (seconds to tens of seconds), so the context can change while one is in
  // flight. Without a guard the older response can land last and overwrite a newer one.
  const reqId = useRef(0);
  useEffect(() => {
    const id = ++reqId.current;
    setErr(null);

    const apply = (s: string, generatedAt: number, shared: boolean) => {
      if (id !== reqId.current) return;
      writeBriefingSummaryCache({ summary: s, generatedAt });
      setSummary(s);
      setSummaryAt(generatedAt);
      setSummaryShared(shared);
    };

    setGenerating(true);
    const force = forceRegenRef.current;
    forceRegenRef.current = false;

    (async () => {
      try {
        if (!force) {
          // A failing shared-cache lookup must not block the local cache or a fresh summary.
          const remote = await fetchBriefingExecutiveSummary({ data: { context } }).catch(
            () => null,
          );
          if (remote?.status === "hit") {
            apply(remote.summary, remote.generatedAt, true);
            return;
          }

          const cached = readBriefingSummaryCache();
          if (cached) {
            apply(cached.summary, cached.generatedAt, false);
            return;
          }
        }

        if (id !== reqId.current) return;

        // The summary on screen stays until its replacement exists: if the provider is down, the
        // analyst keeps the last good one next to the error instead of losing it.
        const s = await summarizerRef.current.summarize(context);
        if (id !== reqId.current) return;
        const generatedAt = Date.now();
        apply(s, generatedAt, false);
        void storeBriefingExecutiveSummary({
          data: { context, summary: s, generatedAt },
        }).catch(() => {
          // Sharing is best effort; the summary is already shown and cached locally.
        });
      } catch (e) {
        if (id === reqId.current) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        // Only the newest request owns the flag; a superseded one must not clear it.
        if (id === reqId.current) setGenerating(false);
      }
    })();

    return () => {
      reqId.current = id + 1;
    };
  }, [context, regenKey]);

  const CopyIcon = copied ? Check : Copy;

  // Until the store attaches, the brief reads as an empty week — hold a loading state instead.
  if (!attached) return <Loading label="Loading briefing…" />;

  return (
    <div className="space-y-4 pb-4">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-primary">
            7-day tactical intelligence briefing
          </p>
          <h1 className="mt-1 text-[1.65rem] leading-tight font-semibold tracking-tight text-balance md:text-[2rem]">
            Unmanned systems: weekly shifts
          </h1>
        </div>
        <time
          dateTime={new Date(now).toISOString()}
          className="mb-1 flex items-center gap-2 text-[13px] text-muted-foreground"
        >
          <CalendarDays className="size-4" aria-hidden />
          {new Date(now).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </time>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
        <Tile
          icon={Box}
          label="New systems"
          open={
            brief.newSystems.length
              ? (c) => (
                  <a href="#new-systems" className={tileClass}>
                    {c}
                  </a>
                )
              : undefined
          }
        >
          <Num>{brief.newSystems.length}</Num>
        </Tile>
        <Tile
          icon={ListFilter}
          label="Spec changes"
          open={
            brief.newClaims.length
              ? (c) => (
                  <a href="#new-claims" className={tileClass}>
                    {c}
                  </a>
                )
              : undefined
          }
        >
          <Num>{brief.newClaims.length}</Num>
        </Tile>
        <Tile
          icon={ScanLine}
          label="Reported systems"
          open={
            brief.reported.length
              ? (c) => (
                  <Link to="/catalog" search={{ sort: "reported" }} className={tileClass}>
                    {c}
                  </Link>
                )
              : undefined
          }
        >
          <Num>{brief.reported.length}</Num>
        </Tile>
        <Tile
          icon={Newspaper}
          label="Reports / outlets"
          open={
            brief.reports
              ? (c) => (
                  <Link to="/dispatches" className={tileClass}>
                    {c}
                  </Link>
                )
              : undefined
          }
        >
          <Num>{brief.reports}</Num>
          <span className="text-base text-muted-foreground"> / {brief.outlets}</span>
        </Tile>
      </div>

      <div className={columns}>
        <BriefingPanel
          icon={FileText}
          className="flex flex-col"
          contentClassName="flex flex-1 flex-col"
          title="Executive summary"
          right={
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Btn
                size="sm"
                variant="quiet"
                title={copied ? "Copied" : "Copy"}
                aria-label={copied ? "Copied" : "Copy"}
                disabled={!summary}
                onClick={async () => {
                  if (!summary) return;
                  try {
                    await navigator.clipboard.writeText(summary);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* clipboard may be unavailable */
                  }
                }}
              >
                <CopyIcon className="size-3.5" aria-hidden />
                <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
              </Btn>
              <Btn
                variant="ghost"
                size="sm"
                className="border-input"
                aria-label={generating ? "Regenerating…" : "Regenerate"}
                title={generating ? "Regenerating…" : "Regenerate"}
                disabled={generating}
                onClick={() => {
                  forceRegenRef.current = true;
                  setRegenKey((k) => k + 1);
                }}
              >
                <RefreshCw
                  className={generating ? "size-3.5 animate-spin" : "size-3.5"}
                  aria-hidden
                />
                <span className="hidden sm:inline">
                  {generating ? "Regenerating…" : "Regenerate"}
                </span>
              </Btn>
            </div>
          }
        >
          {err && (
            <p className="mb-3 text-sm text-destructive" role="alert">
              {summary ? `Could not refresh the summary: ${err}` : err}
            </p>
          )}
          {summary ? (
            <Collapsible lines={BRIEFING_LINES} className="briefing-summary text-[.9375rem]">
              <SummaryText text={summary} />
            </Collapsible>
          ) : (
            !err && (
              <p className="animate-pulse font-mono text-sm text-muted-foreground">
                Compiling briefing…
              </p>
            )
          )}
          <div className="mt-auto pt-4">
            <div className="-mx-4 -mb-4 flex flex-wrap items-center justify-between gap-2 rounded-b-lg border-t bg-muted px-4 py-3 text-xs text-muted-foreground">
              {summary && summaryAt && (
                <details className="min-w-0 flex-1 basis-64">
                  <summary className="cursor-pointer hover:text-foreground">
                    <Clock3 className="mr-1 inline size-3.5" aria-hidden />
                    {basis?.text ?? "Summary details"}
                  </summary>
                  <p className="mt-2">
                    {summaryShared ? "Shared summary" : "Summary"} generated{" "}
                    {new Date(summaryAt).toLocaleString()} · cached until{" "}
                    {new Date(summaryAt + BRIEFING_SUMMARY_TTL_MS).toLocaleString()} (refreshes
                    about twice per day)
                  </p>
                </details>
              )}
              <Tag
                tone={aiConfigured ? "info" : "default"}
                mono={false}
                caps={false}
                className="bg-chart-3/5 text-xs"
              >
                <Sparkles aria-hidden className="size-3.5 shrink-0" />
                <span className="min-w-0">
                  {aiConfigured ? settings.tier2Model : "Local engine"}
                </span>
              </Tag>
            </div>
          </div>
        </BriefingPanel>
        <DomainCoverage systems={drones} reported={brief.reported} />
      </div>

      <div className="space-y-3 rounded-lg border bg-card p-4 shadow-xs empty:hidden">
        <AutonomyPanel since={now - WEEK_MS} />
        <KnownAnswersLine />
        <VerifierPathsLine />
      </div>

      <div className={columns}>
        <BriefingPanel
          title="Latest reports"
          icon={Newspaper}
          right={
            <span className="text-xs text-muted-foreground">
              {headlineOutlets} outlet{headlineOutlets === 1 ? "" : "s"} shown
            </span>
          }
        >
          <ul className="divide-y">
            {brief.headlines.map((h) => (
              <li key={h.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <ExternalSourceLink href={h.url} className="text-sm font-semibold">
                    {h.outlet}
                  </ExternalSourceLink>
                  <TimeAgo iso={h.date} className="text-xs text-muted-foreground" />
                </div>
                <p className="my-2 text-[.9375rem] leading-relaxed">{h.excerpt}</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {h.systems.map((s) => (
                    <SystemChip
                      className="bg-muted font-sans font-medium text-muted-foreground"
                      key={s.id}
                      id={s.id}
                      name={s.name}
                    />
                  ))}
                </div>
              </li>
            ))}
            {!brief.headlines.length && (
              <li>
                <EmptyNote>No reports linked to catalogued systems this week.</EmptyNote>
              </li>
            )}
          </ul>
        </BriefingPanel>
        <NewClaimsPanel claims={brief.newClaims} />
      </div>

      <BriefingPanel
        icon={CalendarRange}
        title="Events"
        right={<span className="text-xs text-muted-foreground">reported this week</span>}
      >
        <ul className="space-y-2">
          {brief.events.slice(0, 12).map((w) => (
            <li
              key={`${w.drone.id}-${w.event.id}`}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <Tag>{EVENT_KIND_LABEL[w.event.kind]}</Tag>
              <SystemChip id={w.drone.id} name={w.drone.name} />
              {w.event.place && <span>{w.event.place}</span>}
              {w.event.country && <CountryBadge code={w.event.country} />}
              <span className="text-xs text-muted-foreground">
                {eventDateText(w.event)} ·{" "}
                {w.outlets === 1 ? "single source" : `${w.outlets} outlets`}
              </span>
            </li>
          ))}
          {!brief.events.length && (
            <li>
              <EmptyNote>No events reported this week.</EmptyNote>
            </li>
          )}
        </ul>
      </BriefingPanel>

      <div className={columns}>
        <BriefingPanel
          icon={Radar}
          title="Most reported this week"
          contentClassName="max-h-[min(22rem,45vh)] overflow-y-auto"
          right={
            <span className="text-xs text-muted-foreground">
              {brief.reports} reports · {brief.outlets} outlets
            </span>
          }
        >
          <ul className="space-y-2">
            {brief.reported.slice(0, 12).map((r) => (
              <li key={r.drone.id} className="flex flex-wrap items-baseline justify-between gap-2">
                <Link
                  to="/systems/$id"
                  params={{ id: r.drone.id }}
                  className="font-semibold hover:text-primary"
                >
                  {r.drone.name}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {r.posts} report{r.posts === 1 ? "" : "s"} · {r.outlets.slice(0, 3).join(", ")}
                  {r.outlets.length > 3 ? ` +${r.outlets.length - 3}` : ""}
                </span>
              </li>
            ))}
            {!brief.reported.length && (
              <li className="text-sm text-muted-foreground">
                No catalogued system was named in this week&apos;s reports.
              </li>
            )}
          </ul>
        </BriefingPanel>
        <BriefingPanel
          icon={Box}
          id="new-systems"
          title="First seen in reporting"
          right={
            <span className="text-xs text-muted-foreground">
              {brief.newSystems.length} this week
            </span>
          }
          contentClassName="max-h-[min(22rem,45vh)] overflow-y-auto"
        >
          <ul className="space-y-2">
            {brief.newSystems.map((d) => (
              <NewSystemItem key={d.id} d={d} />
            ))}
            {!brief.newSystems.length && (
              <li className="text-sm text-muted-foreground">None this week.</li>
            )}
          </ul>
        </BriefingPanel>
      </div>

      <BriefingPanel icon={History} title="Catalog changes">
        <ul className="space-y-2.5">
          {brief.drift.slice(0, 30).map((e, i) => {
            const tone =
              e.kind === "frequency" ? "accent" : e.kind === "payload" ? "danger" : "primary";
            return (
              <li key={i} className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="text-xs text-muted-foreground">{e.date.slice(5, 10)}</span>
                <Link
                  to="/systems/$id"
                  params={{ id: e.drone.id }}
                  className="font-semibold hover:text-primary"
                >
                  {e.drone.name}
                </Link>
                <Tag tone={tone}>{e.kind}</Tag>
                <span className="text-foreground/90">{e.description}</span>
              </li>
            );
          })}
          {!brief.drift.length && (
            <li>
              <EmptyNote>No changes from reporting this week.</EmptyNote>
            </li>
          )}
        </ul>
      </BriefingPanel>
    </div>
  );
}
