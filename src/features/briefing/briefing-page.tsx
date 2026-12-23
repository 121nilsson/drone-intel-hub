import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, Clock3, Copy, FileText, RefreshCw, Sparkles } from "lucide-react";
import { DomainCoverage } from "./domain-coverage";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { useIncidents } from "@/shared/infra/incidents/use-incidents";
import { useDispatches, useDrones, useServices } from "@/shared/infra/use-services";
import { WEEK_MS, buildBriefing, entryResolver } from "@/features/briefing/briefing-data";
import { EngineLine } from "@/features/briefing/engine-line";
import { EventsMapPanel } from "@/features/briefing/events-map-panel";
import { EventsPanel } from "@/features/briefing/events-panel";
import { FiguresPanel } from "@/features/briefing/figures-panel";
import { Kpis } from "@/features/briefing/kpis";
import { useWeek } from "@/features/briefing/use-week";
import { ReportsPanel } from "@/features/briefing/reports-panel";
import { MostReportedPanel, NewSystemsPanel } from "@/features/briefing/system-panels";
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
import { Btn, Loading, Tag, Panel, PageTitle } from "@/shared/ui/primitives";
import { Collapsible } from "@/shared/ui/collapsible";
import { SummaryText } from "@/shared/ui/summary-text";

/** Lines of the executive summary shown before "Show more". */
const BRIEFING_LINES = 9;
const columns = "grid items-start gap-4 lg:grid-cols-2";

export function BriefingPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted)
    return (
      <p className="animate-pulse font-mono text-sm text-muted-foreground">Loading briefing…</p>
    );
  return <Briefing />;
}

function Briefing() {
  const drones = useDrones();
  const dispatches = useDispatches();
  const svc = useServices();
  const { summarizer, settings, aiConfigured, attached } = svc;
  const [now] = useState(() => Date.now());
  const week = useIncidents(7);
  const incidents = week.data?.incidents;
  const stored = svc.drones.list();
  const resolve = useMemo(() => entryResolver(drones, stored), [drones, stored]);
  // Memoised so unrelated re-renders never rebuild the context (and with it, the summary request).
  const brief = useMemo(
    () => buildBriefing(drones, dispatches, now, incidents, resolve),
    [drones, dispatches, now, incidents, resolve],
  );
  const { events, figures, thisWeek, lastWeek, reports, why, newBefore } = useWeek({
    drones,
    now,
    filed: brief.events,
    incidents,
    resolve,
  });
  // A summary is reused until it is too old, whatever has changed since, so it must not be written
  // from half the week: it waits for the incidents, also for an answer at hand to be refreshed. If
  // they cannot be read it is written without them.
  const contextReady = attached && week.status !== "loading" && !week.refreshing;
  const { context } = brief;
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
  const [basisOpen, setBasisOpen] = useState(false);
  const forceRegenRef = useRef(false);
  const summarizerRef = useRef(summarizer);
  summarizerRef.current = summarizer;
  // Summaries are slow (seconds to tens of seconds), so the context can change while one is in
  // flight. Without a guard the older response can land last and overwrite a newer one.
  const reqId = useRef(0);
  useEffect(() => {
    if (!contextReady) return;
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
  }, [context, contextReady, regenKey]);

  const CopyIcon = copied ? Check : Copy;

  // Until the store attaches, the brief reads as an empty week — hold a loading state instead.
  if (!attached) return <Loading label="Loading briefing…" />;

  return (
    <div className="space-y-4 pb-4">
      <PageTitle
        className="mb-5"
        subtitle="7-day tactical intelligence briefing"
        aside={
          <time
            dateTime={new Date(now).toISOString()}
            className="flex items-center gap-2 text-[13px] text-muted-foreground"
          >
            <CalendarDays className="size-4" aria-hidden />
            {new Date(now).toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </time>
        }
      >
        Unmanned systems: weekly shifts
      </PageTitle>

      <Kpis
        week={week}
        counts={thisWeek.counts}
        before={lastWeek && lastWeek.counts}
        newSystems={{
          count: brief.newSystems.length,
          withMaker: brief.newSystems.filter((d) => d.manufacturer).length,
          before: newBefore,
        }}
        now={now}
      />

      <Panel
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
          <Collapsible lines={BRIEFING_LINES} className="text-[.9375rem] leading-6">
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
          <div className="-mx-(--panel-pad) -mb-(--panel-pad) flex flex-wrap items-center justify-between gap-2 rounded-b-lg border-t bg-muted px-(--panel-pad) py-3 text-xs text-muted-foreground">
            {summary && summaryAt && (
              <DisclosureRow
                as="div"
                size="sm"
                className="flex-1 basis-64"
                title={
                  <span className="text-xs font-normal text-muted-foreground">
                    <Clock3 className="mr-1 inline size-3.5" aria-hidden />
                    {basis?.text ?? "Summary details"}
                  </span>
                }
                open={basisOpen}
                onToggle={() => setBasisOpen((o) => !o)}
              >
                <p className="text-xs text-muted-foreground">
                  {summaryShared ? "Shared summary" : "Summary"} generated{" "}
                  {new Date(summaryAt).toLocaleString()} · cached until{" "}
                  {new Date(summaryAt + BRIEFING_SUMMARY_TTL_MS).toLocaleString()} (refreshes about
                  twice per day)
                </p>
              </DisclosureRow>
            )}
            <Tag
              tone={aiConfigured ? "info" : "default"}
              mono={false}
              caps={false}
              className="text-xs"
            >
              <Sparkles aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0">{aiConfigured ? settings.tier2Model : "Local engine"}</span>
            </Tag>
          </div>
        </div>
      </Panel>

      <FiguresPanel figures={figures} />

      <div className={columns}>
        <EventsPanel
          events={events}
          loading={week.status === "loading"}
          incomplete={week.status === "failed" && !week.data}
        />
        <EventsMapPanel week={week} />
      </div>

      <ReportsPanel reports={reports} />

      <div className={columns}>
        <MostReportedPanel
          reported={brief.reported}
          before={lastWeek ? lastWeek.tally : null}
          why={why}
        />
        <NewSystemsPanel systems={brief.newSystems} />
      </div>

      <DomainCoverage reported={brief.reported} />
      <EngineLine since={now - WEEK_MS} />
    </div>
  );
}
