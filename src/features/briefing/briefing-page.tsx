import { Link } from "@tanstack/react-router";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { useEffect, useMemo, useRef, useState } from "react";
import { DOMAINS } from "@/entities/drone/types";
import type { Drone } from "@/entities/drone/types";
import { CountryBadge } from "@/shared/ui/country-badge";
import { useDispatches, useDrones, useServices } from "@/shared/infra/use-services";
import { buildBriefing } from "@/features/briefing/briefing-data";
import { NewClaim } from "@/features/briefing/briefing-data";
import {
  readBriefingSummaryCache,
  writeBriefingSummaryCache,
} from "@/features/briefing/briefing-summary-cache";
import {
  fetchBriefingExecutiveSummary,
  storeBriefingExecutiveSummary,
} from "@/shared/infra/briefing.functions";
import { Loading, Num, Panel, Tag, Card, EmptyNote } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useRelatedIntel, RelatedChips } from "@/shared/ui/intel-graph";

export function BriefingPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted)
    return (
      <p className="animate-pulse font-mono text-sm text-muted-foreground">Loading briefing…</p>
    );
  return <Briefing />;
}

function NewSpecClaimItem({ n, i }: { n: NewClaim; i: number }) {
  const relatedIntel = useRelatedIntel(n.drone.id);
  return (
    <li key={i} className="text-sm">
      <Link
        to="/systems/$id"
        params={{ id: n.drone.id }}
        className="font-semibold hover:text-primary"
      >
        {n.drone.name}
      </Link>{" "}
      <span className="text-muted-foreground">{n.spec.label}:</span>{" "}
      <span className="font-mono">{String(n.claim.value)}</span>
      {n.disputed && (
        <Tag tone="danger" className="ml-1.5 align-middle">
          Disputed
        </Tag>
      )}
      <p className="font-mono text-[11px] text-muted-foreground">
        {n.claim.source.split(" · ")[0]}
      </p>
      {relatedIntel && relatedIntel.edges.length > 0 && (
        <div className="mt-1">
          <RelatedChips edges={relatedIntel.edges} maxChips={2} />
        </div>
      )}
    </li>
  );
}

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
  const { summarizer, attached } = useServices();
  const [now] = useState(() => Date.now());
  // Memoised so unrelated re-renders never rebuild the context (and with it, the summary request).
  const brief = useMemo(() => buildBriefing(drones, dispatches, now), [drones, dispatches, now]);
  const { context } = brief;
  const pulse = DOMAINS.map((dom) => ({
    dom,
    total: drones.filter((d) => d.domain === dom).length,
    reported: brief.reported.filter((r) => r.drone.domain === dom).length,
  }));
  const summarizerRef = useRef(summarizer);
  summarizerRef.current = summarizer;
  // Summaries are slow (seconds to tens of seconds), so the context can change while one is in
  // flight. Without a guard the older response can land last and overwrite a newer one.
  const reqId = useRef(0);
  useEffect(() => {
    const id = ++reqId.current;
    const apply = (summary: string, generatedAt: number) => {
      if (id !== reqId.current) return;
      writeBriefingSummaryCache({ summary, generatedAt });
    };

    (async () => {
      try {
        // A failing shared-cache lookup must not block the local cache or a fresh summary.
        const remote = await fetchBriefingExecutiveSummary({ data: { context } }).catch(() => null);
        if (remote?.status === "hit") {
          apply(remote.summary, remote.generatedAt);
          return;
        }

        const cached = readBriefingSummaryCache();
        if (cached) {
          apply(cached.summary, cached.generatedAt);
          return;
        }

        if (id !== reqId.current) return;

        const s = await summarizerRef.current.summarize(context);
        if (id !== reqId.current) return;
        const generatedAt = Date.now();
        apply(s, generatedAt);
        void storeBriefingExecutiveSummary({
          data: { context, summary: s, generatedAt },
        }).catch(() => {
          // Sharing is best effort.
        });
      } catch {
        // The summary display remains unavailable if generation or caching fails.
      }
    })();

    return () => {
      reqId.current = id + 1;
    };
  }, [context]);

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
        <Card className="p-4">
          <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
            New systems
          </p>
          <p className="mt-2 font-mono text-3xl text-primary">
            <Num>{brief.newSystems.length}</Num>
          </p>
        </Card>
        <Card className="p-4">
          <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
            Spec changes
          </p>
          <p className="mt-2 font-mono text-3xl text-primary">
            <Num>{brief.newClaims.length}</Num>
          </p>
        </Card>
        <Card className="p-4">
          <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
            Reported systems
          </p>
          <p className="mt-2 font-mono text-3xl text-primary">
            <Num>{brief.reported.length}</Num>
          </p>
        </Card>
        <Card className="p-4">
          <p className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
            Reports / outlets
          </p>
          <p className="mt-2 font-mono text-3xl text-primary">
            <Num>{brief.reports}</Num>
            <span className="text-base text-muted-foreground"> / {brief.outlets}</span>
          </p>
        </Card>
      </div>

      <Panel title="Executive summary">
        <EmptyNote>Current result unavailable</EmptyNote>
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
        <Panel title="New spec claims">
          <ul className="space-y-2">
            {brief.newClaims.slice(0, 20).map((n, i) => (
              <NewSpecClaimItem key={i} n={n} i={i} />
            ))}
            {!brief.newClaims.length && (
              <li>
                <EmptyNote>No new claims this week.</EmptyNote>
              </li>
            )}
          </ul>
        </Panel>
      </div>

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
          title="First seen in reporting"
          contentClassName="max-h-[min(22rem,45vh)] overflow-y-auto"
        >
          <ul className="space-y-2">
            {brief.newSystems.slice(0, 8).map((d) => (
              <NewSystemItem key={d.id} d={d} />
            ))}
            {brief.newSystems.length > 8 && (
              <li>
                <Link to="/catalog" className="font-mono text-xs text-primary hover:underline">
                  +{brief.newSystems.length - 8} more in catalog →
                </Link>
              </li>
            )}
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
