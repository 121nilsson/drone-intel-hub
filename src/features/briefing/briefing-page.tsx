import { Link } from "@tanstack/react-router";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { useEffect, useMemo, useRef, useState } from "react";
import { DOMAINS } from "@/entities/drone/types";
import type { Drone } from "@/entities/drone/types";
import { CountryBadge } from "@/shared/ui/country-badge";
import { useDispatches, useDrones, useServices } from "@/shared/infra/use-services";
import { WEEK_MS, buildBriefing } from "@/features/briefing/briefing-data";
import { AutonomyPanel } from "@/features/briefing/autonomy-panel";
import { KnownAnswersLine } from "@/features/briefing/known-answers-line";
import { NewClaimsPanel } from "@/features/briefing/new-claims-panel";
import { VerifierPathsLine } from "@/features/briefing/verifier-paths-line";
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
import { Btn, Loading, Num, Panel, Tag, Card, EmptyNote } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useRelatedIntel, RelatedChips } from "@/shared/ui/intel-graph";
import { Collapsible } from "@/shared/ui/collapsible";
import { SummaryText } from "@/shared/ui/summary-text";
import { EVENT_KIND_LABEL, eventDateText } from "@/shared/ui/event-labels";

/** Lines of the executive summary shown before "Show more". */
const BRIEFING_LINES = 12;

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
  label,
  children,
  open,
}: {
  label: string;
  children: React.ReactNode;
  open?: ((content: React.ReactNode) => React.ReactNode) | undefined;
}) {
  const body = (
    <div className="p-4">
      <p className="flex justify-between font-mono text-xs uppercase tracking-widest text-muted-foreground">
        {label}
        {open && <span aria-hidden="true">→</span>}
      </p>
      <p className="mt-2 font-mono text-3xl text-primary">{children}</p>
    </div>
  );
  return <Card interactive={!!open}>{open ? open(body) : body}</Card>;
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
  const pulse = DOMAINS.map((dom) => ({
    dom,
    total: drones.filter((d) => d.domain === dom).length,
    reported: brief.reported.filter((r) => r.drone.domain === dom).length,
  }));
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

  // Until the store attaches, the brief reads as an empty week — hold a loading state instead.
  if (!attached) return <Loading label="Loading briefing…" />;

  return (
    <div className="space-y-6">
      <div>
        <p className="font-mono text-xs uppercase tracking-widest text-primary">
          7-day tactical intelligence briefing
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
          Unmanned systems: weekly shifts
        </h1>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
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

      <Panel
        title="Executive summary"
        right={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Tag tone={aiConfigured ? "primary" : "default"}>
              {aiConfigured ? settings.tier2Model : "local engine"}
            </Tag>
            <Btn
              variant="ghost"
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
              {copied ? "Copied" : "Copy"}
            </Btn>
            <Btn
              variant="ghost"
              disabled={generating}
              onClick={() => {
                forceRegenRef.current = true;
                setRegenKey((k) => k + 1);
              }}
            >
              {generating ? "Regenerating…" : "Regenerate"}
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
          <>
            <Collapsible lines={BRIEFING_LINES} className="text-sm leading-relaxed">
              <SummaryText text={summary} />
            </Collapsible>
            {summaryAt && (
              <p className="mt-3 font-mono text-[11px] text-muted-foreground">
                {basis && <span className="block text-foreground/80">{basis.text}</span>}
                {summaryShared ? "Shared summary" : "Summary"} generated{" "}
                {new Date(summaryAt).toLocaleString()} · cached until{" "}
                {new Date(summaryAt + BRIEFING_SUMMARY_TTL_MS).toLocaleString()} (refreshes about
                twice per day)
              </p>
            )}
          </>
        ) : (
          !err && (
            <p className="animate-pulse font-mono text-sm text-muted-foreground">
              Compiling briefing…
            </p>
          )
        )}
      </Panel>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {pulse.map((p) => (
          <Card key={p.dom} className="p-4">
            <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
              {p.dom} domain
            </p>
            <p className="mt-2 font-mono text-3xl text-primary">{p.total}</p>
            <p className="font-mono text-xs text-muted-foreground">
              systems · <span className="text-accent">{p.reported} reported/7d</span>
            </p>
          </Card>
        ))}
      </div>

      <AutonomyPanel since={now - WEEK_MS} />
      <KnownAnswersLine />
      <VerifierPathsLine />

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Latest reports" className="lg:col-span-2">
          <ul className="space-y-2.5">
            {brief.headlines.map((h) => (
              <Card as="li" key={h.id} className="p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <ExternalSourceLink href={h.url} className="font-mono text-xs">
                    {h.outlet}
                  </ExternalSourceLink>
                  <TimeAgo iso={h.date} className="font-mono text-xs text-muted-foreground" />
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-foreground/90">{h.excerpt}</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {h.systems.map((s) => (
                    <SystemChip key={s.id} id={s.id} name={s.name} />
                  ))}
                </div>
              </Card>
            ))}
            {!brief.headlines.length && (
              <li>
                <EmptyNote>No reports this week.</EmptyNote>
              </li>
            )}
          </ul>
        </Panel>
        <NewClaimsPanel claims={brief.newClaims} />
      </div>

      <Panel
        title="Events"
        right={<span className="font-mono text-xs text-muted-foreground">reported this week</span>}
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
              <span className="font-mono text-xs text-muted-foreground">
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
      </Panel>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Most reported this week"
          className="lg:col-span-2"
          contentClassName="max-h-[min(22rem,45vh)] overflow-y-auto"
          right={
            <span className="font-mono text-xs text-muted-foreground">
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
                <span className="font-mono text-xs text-muted-foreground">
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
        </Panel>
        <Panel
          id="new-systems"
          title="First seen in reporting"
          right={
            <span className="font-mono text-xs text-muted-foreground">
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
        </Panel>
      </div>

      <Panel title="Catalog changes">
        <ul className="space-y-2.5">
          {brief.drift.slice(0, 30).map((e, i) => {
            const tone =
              e.kind === "frequency" ? "accent" : e.kind === "payload" ? "danger" : "primary";
            return (
              <li key={i} className="flex flex-wrap items-baseline gap-2 text-sm">
                <span className="font-mono text-xs text-muted-foreground">
                  {e.date.slice(5, 10)}
                </span>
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
      </Panel>
    </div>
  );
}
