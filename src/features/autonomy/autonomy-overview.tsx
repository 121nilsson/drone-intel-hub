import { useMemo } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import { overBudgetReason, STRATUM_MIN } from "@/entities/drone/verifier-controls";
import { useDrones } from "@/shared/infra/use-services";
import { BoundMeter } from "@/shared/ui/bound-meter";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import { cn } from "@/lib/utils";
import { readerCounts } from "./reader-counts";
import { SplitBar } from "./split-bar";
import {
  useChallenger,
  useControls,
  useProbeReport,
  useVerifierPaths,
} from "./use-autonomy-status";
import { pathStatus } from "./verifier-paths-view";

/**
 * The top of the Autonomy page: the chain a claim passes, each step with its one number and
 * whether it acts, and every measured error rate against its budget in one plot. The panels below
 * hold the detail; these read the same answers (use-autonomy-status.ts).
 */

type Tone = "ok" | "warn" | "bad" | "muted";
const TONE: Record<Tone, string> = {
  ok: "text-primary",
  warn: "text-warning",
  bad: "text-destructive",
  muted: "text-muted-foreground",
};

const fmt = (n: number) => n.toLocaleString("en-US");

function Step({
  n,
  title,
  value,
  hint,
  state,
  tone,
}: {
  n: string;
  title: string;
  value: string;
  hint: string;
  state: string;
  tone: Tone;
}) {
  return (
    <li className="flex min-w-0 flex-col gap-1 bg-card px-(--panel-pad) py-4">
      <span className="text-xs text-muted-foreground">{n}</span>
      <h3 className="text-sm font-medium">{title}</h3>
      <span className="font-mono text-xl tabular-nums">{value}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
      <span className={cn("mt-1 flex items-center gap-1.5 text-xs", TONE[tone])}>
        <span aria-hidden className="size-1.5 rounded-full bg-current" />
        {state}
      </span>
    </li>
  );
}

export interface ChainCoverage {
  checked: number;
  verified: number;
  rejected: number;
  uncertain: number;
}

export function ChainOverview({
  coverage,
  decided,
  medianSources,
  ranAt,
}: {
  coverage: ChainCoverage;
  decided: number;
  medianSources: number;
  ranAt: string | null;
}) {
  const drones = useDrones();
  const reader = useMemo(() => readerCounts(drones), [drones]);
  const readings = reader.supported + reader.unsupported + reader.uncertain;
  const controlsLoad = useControls();
  const challengerLoad = useChallenger();
  const pathsLoad = useVerifierPaths();
  const controls = controlsLoad.data;
  const challenger = challengerLoad.data;
  const paths = pathsLoad.data;

  const voting = controls?.strata.filter((s) => s.votes.support || s.votes.objection).length;
  const challengerVotes = challenger?.families
    .flatMap((f) => f.strata)
    .filter((s) => s.votes.objection).length;
  const held = paths?.paths.filter((p) => p.standing.kind === "held").length;
  // A measurement that could hold something: "nothing counts" means every kind is a known leak.
  const verdicts = paths?.paths.map((p) => pathStatus(p).key) ?? [];
  const canHold = verdicts.some((k) => k === "within" || k === "over" || k === "unproven");
  const measuredOnlyLeaks = !canHold && verdicts.includes("nothing_counts");

  return (
    <Panel
      id="chain"
      title="The chain a claim passes"
      right={
        <span className="text-xs text-muted-foreground">
          Each step is graded by the next one, never by itself
        </span>
      }
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span>
          <span className="font-mono tabular-nums">{fmt(coverage.checked)}</span>{" "}
          <span className="text-muted-foreground">machine claims checked</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {ranAt ? `Last run ${ranAt.slice(11, 16)}` : "Stored verdicts, not run on this visit"}
        </span>
      </div>
      <SplitBar
        className="mt-2"
        height="h-7"
        label="Deterministic verdicts"
        parts={[
          { n: coverage.verified, label: "verified", tone: "primary" },
          { n: coverage.rejected, label: "rejected", tone: "danger" },
          { n: coverage.uncertain, label: "uncertain", tone: "faint" },
        ]}
      />
      <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full bg-primary" />
          <span className="shrink-0 font-mono text-foreground tabular-nums">
            {fmt(coverage.verified)}
          </span>
          verified
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full bg-destructive" />
          <span className="shrink-0 font-mono text-foreground tabular-nums">
            {fmt(coverage.rejected)}
          </span>
          rejected, not counted
        </li>
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="size-2 rounded-full bg-border ring-1 ring-muted-foreground/40"
          />
          <span className="shrink-0 font-mono text-foreground tabular-nums">
            {fmt(coverage.uncertain)}
          </span>
          uncertain, shown as unconfirmed and sent to the second reader
        </li>
      </ul>

      <ol className="-mx-(--panel-pad) mt-4 -mb-(--panel-pad) grid gap-px border-t border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        <Step
          n="1 · No model"
          title="Deterministic checks"
          value={pct(decided)}
          hint={`decided; median ${medianSources} independent source${medianSources === 1 ? "" : "s"} per verified claim`}
          state={coverage.checked ? "Acting" : "Nothing checked yet"}
          tone={coverage.checked ? "ok" : "muted"}
        />
        <Step
          n="2 · Another model"
          title="Second reader"
          value={fmt(reader.supported)}
          hint={`supported of ${fmt(readings)} readings; it votes only where controls earn it`}
          state={
            controlsLoad.error
              ? "Could not read its controls"
              : voting === undefined
                ? "Reading its controls…"
                : controls!.strata.length === 0
                  ? "No controls decided yet, so no vote"
                  : `Votes in ${voting} of ${controls!.strata.length} families and languages`
          }
          tone={
            controlsLoad.error ? "bad" : voting === undefined ? "muted" : voting ? "ok" : "warn"
          }
        />
        <Step
          n="3 · A third family"
          title="Challenger"
          value={challenger ? fmt(challenger.challenged) : "—"}
          hint={
            challenger
              ? `challenged, ${challenger.contradicted} contradicted too; ${challenger.waiting} waiting`
              : "reading its record…"
          }
          state={
            challengerLoad.error
              ? "Could not read its record"
              : !challenger
                ? "Reading its record…"
                : challenger.backed
                  ? `Took ${challenger.backed} out of the count`
                  : challengerVotes
                    ? "Holds a vote, has taken nothing out"
                    : "Takes nothing out yet"
          }
          tone={
            challengerLoad.error
              ? "bad"
              : !challenger
                ? "muted"
                : challenger.backed || challengerVotes
                  ? "ok"
                  : "warn"
          }
        />
        <Step
          n="Brake"
          title="Verifier paths"
          value={held === undefined ? "—" : `${held} held`}
          hint={
            paths
              ? `of ${paths.paths.length} paths${paths.lastRunAt ? `; last run ${dateTime(paths.lastRunAt)}` : "; not run yet"}`
              : "reading the paths…"
          }
          state={
            pathsLoad.error
              ? "Could not read the paths"
              : !paths
                ? "Reading the paths…"
                : !paths.switchOn
                  ? "Switch off: measures nothing"
                  : held
                    ? `${held} path${held === 1 ? "" : "s"} held`
                    : canHold
                      ? "Measured, none held"
                      : measuredOnlyLeaks
                        ? "Measured; every kind is a known leak"
                        : "Too few posts to measure"
          }
          tone={
            pathsLoad.error || (paths && !paths.switchOn) || held ? "bad" : canHold ? "ok" : "muted"
          }
        />
      </ol>
    </Panel>
  );
}

interface BudgetLine {
  what: string;
  where: string;
  errors: number;
  of: number;
  /** Errors over `of`, the n the bound is computed over; null with nothing decided. */
  rate: number | null;
  bound: number;
  /** Over only when the rate itself is: a low rate whose bound is still high lacks cases. */
  over: boolean;
  /** Too few cases to show it within budget either way. */
  short: boolean;
  /** Said under the count: what the n counts. */
  unit?: string;
}

/** The second reader's controls and the known answers, as error rates against the budget. */
export function ErrorBudgets() {
  const controls = useControls();
  const probes = useProbeReport();
  const c = controls.data;
  const p = probes.data?.summary.total;

  const lines: BudgetLine[] = [];
  const line = (
    what: string,
    where: string,
    errors: number,
    decided: number,
    bound: number,
  ): BudgetLine => {
    const over = bound > AUDIT_BUDGET && overBudgetReason(decided, errors).kind === "rate";
    return {
      what,
      where,
      errors,
      of: decided,
      rate: decided ? errors / decided : null,
      bound,
      over,
      short: !over && (bound > AUDIT_BUDGET || decided < STRATUM_MIN),
      unit: "decided",
    };
  };
  if (c) {
    lines.push(
      line(
        "Second reader supports an altered figure",
        `Controls · ${c.summary.uncertain} uncertain left out`,
        c.summary.supported,
        c.summary.supported + c.summary.unsupported,
        c.summary.falseSupportBound,
      ),
      line(
        "Second reader supports a wrong system",
        `Controls · ${c.wrongSystem.uncertain} uncertain left out`,
        c.wrongSystem.supported,
        c.wrongSystem.supported + c.wrongSystem.unsupported,
        c.wrongSystem.falseSupportBound,
      ),
      line(
        "Second reader objects to a true claim",
        `Controls · ${c.trueControls.missed} missed, not objections`,
        c.trueControls.falseObjections,
        c.trueControls.supported + c.trueControls.falseObjections,
        c.trueControls.falseObjectionBound,
      ),
    );
  }
  if (p && p.checks) {
    // The bound is over independent posts (a post and its variants count once), so the count
    // beside it is too; the checks are said in the line under it.
    const over = p.status === "over" && !p.short;
    lines.push({
      what: "The whole chain files a false figure or the wrong system",
      where: `Known answers · ${p.wrong} wrong of ${p.checks} checks`,
      errors: p.wrongUnits,
      of: p.units,
      rate: p.units ? p.wrongUnits / p.units : null,
      bound: p.bound,
      over,
      short: p.short || p.status === "too_few",
      unit: "independent posts",
    });
  }

  // A kind with nothing decided bounds at 100 % and would squash every other meter.
  const top = Math.max(
    AUDIT_BUDGET * 2,
    ...lines.filter((l) => l.rate !== null).map((l) => l.bound),
  );
  const max = Math.min(1, Math.ceil(top * 20) / 20);
  const loading = (!c && !controls.error) || (!probes.data && !probes.error);

  return (
    <Panel
      id="budgets"
      title="Error budgets"
      right={
        <span className="text-xs text-muted-foreground">
          Dot: the rate seen. Bar: to its 95% upper bound. Dashed line: the {pct(AUDIT_BUDGET)}{" "}
          budget
        </span>
      }
      contentClassName="p-0"
    >
      {controls.error && (
        <p role="alert" className="px-(--panel-pad) pt-3 text-sm text-destructive">
          Could not load the controls ({controls.error}).
        </p>
      )}
      {probes.error && (
        <p role="alert" className="px-(--panel-pad) pt-3 text-sm text-destructive">
          Could not load the known answers ({probes.error}).
        </p>
      )}
      {lines.length === 0 ? (
        <p className="p-(--panel-pad) text-sm text-muted-foreground">
          {loading
            ? "Loading…"
            : "Nothing measured yet: no controls asked and no known answers probed."}
        </p>
      ) : (
        <>
          <div
            aria-hidden
            className="hidden grid-cols-[minmax(0,1.5fr)_7rem_minmax(0,2fr)_9rem] gap-5 px-(--panel-pad) pt-3 pb-1 text-xs text-muted-foreground md:grid"
          >
            <span>What is measured</span>
            <span className="text-right">Seen</span>
            <span className="relative font-mono">
              <span>0%</span>
              <span
                className="absolute -translate-x-1/2"
                style={{ left: `${(AUDIT_BUDGET / max) * 100}%` }}
              >
                {pct(AUDIT_BUDGET)}
              </span>
              <span className="absolute right-0">{pct(max)}</span>
            </span>
            <span className="text-right">Upper bound</span>
          </div>
          <ul>
            {lines.map((l) => (
              <li
                key={l.what}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 border-t border-border px-(--panel-pad) py-3 first:border-t-0 md:grid-cols-[minmax(0,1.5fr)_7rem_minmax(0,2fr)_9rem] md:first:border-t"
              >
                <div className="min-w-0">
                  <div className="text-sm">{l.what}</div>
                  <div className="text-xs text-muted-foreground">{l.where}</div>
                </div>
                <span className="text-right font-mono text-sm tabular-nums">
                  {l.errors} of {fmt(l.of)}
                  {l.unit && (
                    <span className="block font-sans text-xs text-muted-foreground">{l.unit}</span>
                  )}
                </span>
                <div className="col-span-2 md:col-span-1">
                  <BoundMeter
                    rate={l.rate}
                    bound={l.bound}
                    budget={AUDIT_BUDGET}
                    max={max}
                    over={l.over}
                    short={l.short}
                    label={`${l.what}: ${l.errors} of ${l.of} ${l.unit ?? ""}, upper bound ${pctPrecise(l.bound)}, budget ${pct(AUDIT_BUDGET)}`}
                  />
                </div>
                <span
                  className={cn(
                    "col-span-2 text-right font-mono text-sm tabular-nums md:col-span-1",
                    l.over
                      ? "text-destructive"
                      : l.short
                        ? "text-muted-foreground"
                        : "text-primary",
                  )}
                >
                  {pctPrecise(l.bound)}
                  <span className="ml-1 font-sans text-xs">
                    {l.over ? "over budget" : l.short ? "too few to show it" : "within"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
