import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useHeadline } from "@/shared/infra/analytics/use-headline";
import { useAttached, useSources } from "@/shared/infra/use-services";
import { BoundMeter } from "@/shared/ui/bound-meter";
import { dateTime, pct, pctPrecise, shortCount } from "@/shared/ui/format";
import { Loading, PageTitle, Panel } from "@/shared/ui/primitives";
import { useJobStatus } from "@/shared/ui/use-job-status";
import { cn } from "@/lib/utils";
import { thingsToLookAt, type LookItem } from "./engine-view";
import { auditRates, chainRates, meterMax, rateText, type ErrorRate } from "./error-rates";
import { weekUses } from "./performance/weekly-accounts";
import { sourceStanding } from "./source-standing";
import { useAuditStatus, useProbeReport } from "./use-autonomy-status";
import {
  useCostReport,
  useNotifyStatus,
  useOpsStatus,
  useSwitches,
  useWeekPerformance,
} from "./use-operations-status";

/**
 * The engine in four questions: is it right, does it run, is it improving, what does it cost. Every
 * number is read by the function its detail page uses, and each panel leads there; nothing is
 * measured here.
 */

const more = "text-xs font-medium text-primary hover:underline";
const quiet = "text-sm text-muted-foreground";

function Failed({ what, error }: { what: string; error: string }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {what} could not be read ({error}).
    </p>
  );
}

function RateLine({ r, max }: { r: ErrorRate; max: number }) {
  return (
    <li className="space-y-1 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-sm">
        <span>{r.what}</span>
        <span className="font-mono tabular-nums">
          {r.errors} of {r.of.toLocaleString("en-US")}{" "}
          <span className={cn("font-sans", r.state === "over" ? "text-destructive" : quiet)}>
            {r.bound === null ? r.verdict : `at most ${pctPrecise(r.bound)}`}
          </span>
        </span>
      </div>
      <BoundMeter
        rate={r.rate}
        bound={r.bound ?? r.rate ?? 0}
        budget={r.budget}
        max={max}
        over={r.state === "over"}
        short={r.state === "short" || r.state === "open"}
        label={rateText(r)}
      />
      <p className="text-xs text-muted-foreground">{r.measuredOn}</p>
    </li>
  );
}

function IsItRight() {
  const audit = useAuditStatus();
  const probes = useProbeReport();
  const rates = [...auditRates(audit.data), ...chainRates(probes.data?.summary.total)];
  const loading = (!audit.data && !audit.error) || (!probes.data && !probes.error);
  const max = meterMax(rates);
  return (
    <Panel
      title="Is it right?"
      right={
        <span className="flex gap-4">
          <Link to="/audit" className={more}>
            Audit →
          </Link>
          <Link to="/autonomy" hash="budgets" className={more}>
            Every check →
          </Link>
        </span>
      }
    >
      <div className="space-y-3">
        {audit.error && <Failed what="The audit" error={audit.error} />}
        {probes.error && <Failed what="The known answers" error={probes.error} />}
        {rates.length > 0 && (
          <>
            <p className="text-xs text-muted-foreground">
              Wrong of checked. Dot: the rate seen. Bar: to its 95% upper bound. Dashed line: the{" "}
              {pct(rates[0]!.budget)} budget. The axis ends at {pct(max)}.
            </p>
            <ul>
              {rates.map((r) => (
                <RateLine key={r.id} r={r} max={max} />
              ))}
            </ul>
          </>
        )}
        {loading ? (
          <p className={quiet}>Loading the measurements…</p>
        ) : (
          rates.length === 0 &&
          !audit.error &&
          !probes.error && (
            <p className={quiet}>
              {audit.data?.available === false
                ? "The measurements need the server database."
                : "Nothing is measured yet."}
            </p>
          )
        )}
      </div>
    </Panel>
  );
}

const DOT: Record<LookItem["tone"], string> = {
  danger: "bg-destructive",
  warning: "bg-warning",
  muted: "bg-muted-foreground/60",
};

function DoesItRun() {
  const jobs = useJobStatus();
  const switches = useSwitches();
  const cost = useCostReport();
  const ops = useOpsStatus();
  const notify = useNotifyStatus();
  const sources = useSources();
  const items = thingsToLookAt({
    jobs: jobs.jobs,
    switches: switches.data,
    cost: cost.data,
    ops: ops.data,
    notify: notify.data,
    sources: sourceStanding(sources),
  });
  const parts = [
    { what: "jobs", ready: !!jobs.jobs, failed: jobs.unavailable },
    { what: "switches", ready: !!switches.data, failed: !!switches.error },
    { what: "daily ceilings", ready: !!cost.data, failed: !!cost.error },
    { what: "backups", ready: !!ops.data, failed: !!ops.error },
    { what: "webhook", ready: !!notify.data, failed: !!notify.error },
  ];
  const unread = parts.filter((p) => p.failed).map((p) => p.what);
  const waiting = parts.some((p) => !p.ready && !p.failed);
  return (
    <Panel
      title="Does it run?"
      right={
        <Link to="/operations" className={more}>
          Operations →
        </Link>
      }
    >
      <div className="space-y-3">
        <p className={quiet}>
          {waiting
            ? "Reading jobs, switches, ceilings and backups…"
            : items.length
              ? `${items.length} ${items.length === 1 ? "thing" : "things"} to look at`
              : unread.length
                ? "Nothing to look at in what could be read"
                : `Nothing to look at: ${jobs.jobs!.length} jobs, the backups and every ceiling are fine`}
        </p>
        {unread.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            Could not be read: {unread.join(", ")}.
          </p>
        )}
        <ul className="divide-y divide-border" aria-label="Things to look at">
          {items.map((i) => (
            <li key={i.id} className="flex min-w-0 items-start gap-3 py-2.5 first:pt-0 last:pb-0">
              <span
                aria-hidden
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[i.tone])}
              />
              <span className="min-w-0">
                <Link
                  to={i.to}
                  {...(i.hash ? { hash: i.hash } : {})}
                  className="text-sm hover:text-primary hover:underline"
                >
                  {i.text}
                </Link>
                {i.note && <span className="block text-xs text-muted-foreground">{i.note}</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

function Share({ value, over }: { value: number; over?: boolean }) {
  return (
    <div aria-hidden className="h-1.5 rounded-full bg-muted">
      <div
        className={cn("h-full rounded-full", over ? "bg-warning" : "bg-primary")}
        style={{ width: `${Math.min(100, value * 100)}%` }}
      />
    </div>
  );
}

function IsItImproving() {
  const { count: n, trend } = useHeadline();
  const num = (v: number) => v.toLocaleString("en-US");
  return (
    <Panel
      title="Is it improving?"
      right={
        <Link to="/catalog" className={more}>
          Systems →
        </Link>
      }
    >
      <div className="space-y-3">
        <p className="text-sm">
          <span className="font-mono text-xl tabular-nums">{num(n.confirmed)}</span> of{" "}
          <span className="font-mono tabular-nums">{num(n.systems)}</span> systems have a confirmed
          headline figure
        </p>
        <Share value={n.systems ? n.confirmed / n.systems : 0} />
        <p className="text-xs text-muted-foreground">
          {num(n.withFigure - n.confirmed)} more have one that no check has confirmed, and{" "}
          {num(n.systems - n.withFigure)} have none. A headline figure is range, speed, endurance,
          payload, weight, size or altitude.
        </p>
        <p className="text-xs text-muted-foreground">
          Of the {num(n.scoped.systems)} known to be unmanned or counter-drone,{" "}
          {num(n.scoped.confirmed)} have a confirmed one
          {n.scoped.systems > 0 && ` (${pct(n.scoped.confirmed / n.scoped.systems)})`}.
        </p>
        <p className="text-xs text-muted-foreground">{trend}</p>
      </div>
    </Panel>
  );
}

function WhatDoesItCost() {
  const { data: report, error } = useWeekPerformance();
  const uses = report ? weekUses(report) : [];
  const resets = [...new Set(uses.map((u) => u.resets))];
  return (
    <Panel
      title="What does it cost?"
      right={
        <Link to="/ai-performance" className={more}>
          AI performance →
        </Link>
      }
    >
      <div className="space-y-4">
        {error && <Failed what="The budgets" error={error} />}
        {!report && !error && <p className={quiet}>Loading the budgets…</p>}
        {report && uses.length === 0 && (
          <p className={quiet}>No account has a weekly budget to measure against.</p>
        )}
        {uses.map((u) => (
          <div key={`${u.account}:${u.direction}`} className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-sm">
              <span>
                {u.account} {u.direction} <span className="text-muted-foreground">this week</span>
              </span>
              <span className="font-mono tabular-nums">
                {u.share === null ? "Zero cap" : pctPrecise(u.share)}{" "}
                <span className="font-sans text-xs text-muted-foreground">
                  {shortCount(u.used)} of {shortCount(u.quota)}
                </span>
              </span>
            </div>
            <Share value={u.share ?? 0} over={u.over} />
            {u.over && (
              <p className="text-xs text-warning">Above what is left of the week at this pace</p>
            )}
          </div>
        ))}
        {uses.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Weighted tokens against the weekly quota
            {resets.length === 1
              ? `, which resets ${dateTime(resets[0]!)} UTC.`
              : " of each account."}
          </p>
        )}
      </div>
    </Panel>
  );
}

function Four({ children }: { children: ReactNode }) {
  return <div className="grid items-start gap-6 lg:grid-cols-2">{children}</div>;
}

export function EnginePage() {
  const attached = useAttached();
  // Until the store attaches the catalogue is the seed, and its counts would pass for the real ones.
  if (!attached) return <Loading label="Loading engine health…" />;
  return (
    <div className="space-y-6">
      <PageTitle subtitle="Whether the engine is right, runs, improves and stays within budget. Each part leads to the page with the detail.">
        Engine health
      </PageTitle>
      <Four>
        <IsItRight />
        <DoesItRun />
        <IsItImproving />
        <WhatDoesItCost />
      </Four>
    </div>
  );
}
