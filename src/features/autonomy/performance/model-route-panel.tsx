import { MIN_MEASURED_SHARE } from "@/entities/ops/route-performance";
import { useId, useState } from "react";
import type {
  ModelRouteReport,
  RouteCandidateRow,
  RouteTierRow,
} from "@/shared/contracts/model-route-report";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { pctPrecise } from "@/shared/ui/format";
import { Btn, Panel } from "@/shared/ui/primitives";
import { cn } from "@/lib/utils";
import { modelOn } from "@/entities/ops/model-name";
import { costText, rateAxisMax, TOO_FEW, whyText } from "./model-choice";

/**
 * Which configured model each extraction tier tries first, and the numbers behind it: verified
 * rate with its n and 95% range, and cost per verified claim, over the last 30 days. The system
 * chooses (evaluation:routes) from exactly these and can only reorder what the environment sets.
 */

const GRID =
  "grid grid-cols-1 gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1.3fr)_minmax(10rem,1.5fr)_7.5rem_8.5rem_5rem] md:items-center";

const fmt = (n: number) => n.toLocaleString("en");

export function ModelRoutePanel({
  report,
  error,
}: {
  report: ModelRouteReport | null;
  error: string | null;
}) {
  const [open, setOpen] = useState(false);
  const max = report ? rateAxisMax(report.tiers) : 1;
  const covered = report?.tiers
    .flatMap((t) => t.candidates)
    .filter((c) => c.totals?.sent)
    .map((c) => c.totals!.coverage);
  return (
    <Panel
      id="choice"
      title="Model choice"
      contentClassName="p-0"
      right={
        report && (
          <span className="text-xs text-muted-foreground">
            {report.enabled
              ? "The system reorders the models on what they get verified"
              : "Switched off: the configured order applies"}
          </span>
        )
      }
    >
      {error && (
        <p role="alert" className="px-(--panel-pad) py-3 text-sm text-destructive">
          The model choice could not be read: {error}
        </p>
      )}
      {!report && !error && (
        <p className="px-(--panel-pad) py-3 text-sm text-muted-foreground">Loading…</p>
      )}
      {report && report.tiers.length === 0 && (
        <p className="px-(--panel-pad) py-3 text-sm text-muted-foreground">
          No database is configured, so no verdicts are kept and the configured order applies
        </p>
      )}
      {report?.tiers.map((t) => (
        <Tier key={t.tier} tier={t} max={max} />
      ))}
      {report && report.tiers.length > 0 && (
        <div className="space-y-3 border-t border-border px-(--panel-pad) py-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-2">
              <span aria-hidden className="size-2.5 rounded-full bg-primary" />
              First choice, with its 95% range
            </span>
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2.5 rounded-full border-2 border-muted-foreground bg-card"
              />
              Under {TOO_FEW} verdicts, too few to tell
            </span>
            {covered && covered.length > 0 && (
              <span>
                Cost and timings are measured on {pctPrecise(Math.min(...covered))} to{" "}
                {pctPrecise(Math.max(...covered))} of calls; a switch needs{" "}
                {pctPrecise(MIN_MEASURED_SHARE)}
              </span>
            )}
          </div>
          <ul>
            <DisclosureRow
              title="When a challenger takes over"
              open={open}
              onToggle={() => setOpen((o) => !o)}
            >
              <ul className="ml-5 list-disc space-y-1 text-sm text-muted-foreground">
                <li>
                  At least 200 verdicts on each side in {report.windowDays} days, and a verified
                  rate that is not worse
                </li>
                <li>
                  Then at least 15% lower cost per verified claim, or about the same cost with
                  clearly better quality or a 20% lower median time
                </li>
                <li>
                  100 successful first calls on each side, timed on the first model&apos;s mix of
                  input sizes, with no worse P95 or timeout rate
                </li>
                <li>
                  It only reorders the providers and models set in the environment, and is taken
                  back when its pair stops qualifying, its rate falls more than 3 points or a speed
                  advantage goes away on fresh samples
                </li>
                <li>
                  {report.enabled
                    ? `${Math.round(report.explorationShare * 100)}% of extraction calls try the next model first, so a fallback keeps earning evidence. The second reader, the jury, controls and translation never do`
                    : "Nothing explores and no stored choice is read while the switch is off"}
                </li>
              </ul>
            </DisclosureRow>
          </ul>
        </div>
      )}
    </Panel>
  );
}

function Tier({ tier: t, max }: { tier: RouteTierRow; max: number }) {
  const a = t.attribution;
  const name = t.tier === "tier1" ? "Tier 1" : "Tier 2";
  return (
    <section aria-label={name} className="border-t border-border first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-(--panel-pad) pt-4 pb-1">
        <h3 className="text-sm font-medium">{name}</h3>
        <span className="text-xs text-muted-foreground">{whyText(t.why)}</span>
      </div>
      <div
        className={cn(
          GRID,
          "hidden px-(--panel-pad) pt-2 pb-1 text-xs text-muted-foreground md:grid",
        )}
      >
        <span>Model</span>
        <Axis max={max} />
        <span className="text-right">Per verified claim</span>
        <span className="text-right">P50 / P95</span>
        <span className="text-right">Timeouts</span>
      </div>
      <ul>
        {t.candidates.map((c) => (
          <Candidate key={`${c.provider}/${c.model}`} c={c} max={max} />
        ))}
      </ul>
      <p className="px-(--panel-pad) pt-2 pb-4 text-xs text-muted-foreground">
        {fmt(a.attributed)} claims credited to a {name.toLowerCase()} model
        {a.inferred ? ` (${fmt(a.inferred)} inferred from older records)` : ""}. Left out:{" "}
        {fmt(a.unknown)} with no known producer, {fmt(a.unmatched)} ambiguous or outside this chain,{" "}
        {fmt(a.otherTier)} read in the other tier
      </p>
    </section>
  );
}

/** A column's name: shown on a phone, where the header row is hidden; read out at every width. */
function Cell({ children }: { children: string }) {
  return (
    <span className="mr-2 font-sans text-xs text-muted-foreground md:sr-only">{children}</span>
  );
}

function Axis({ max }: { max: number }) {
  const ticks = [0, max / 2, max];
  return (
    <span aria-hidden className="relative block h-4 font-mono">
      {ticks.map((t, i) => (
        <span
          key={t}
          className={cn("absolute", i === 0 ? "left-0" : i === 1 ? "-translate-x-1/2" : "right-0")}
          style={i === 1 ? { left: "50%" } : undefined}
        >
          {Math.round(t * 100)}%
        </span>
      ))}
    </span>
  );
}

function Candidate({ c, max }: { c: RouteCandidateRow; max: number }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const cost = costText(c.cost);
  const few = c.n < TOO_FEW;
  const at = (x: number) => `${Math.min(100, Math.max(0, (x / max) * 100))}%`;
  const fill = c.first ? "bg-primary" : few ? "bg-muted-foreground/50" : "bg-muted-foreground";
  return (
    <li className="border-t border-border px-(--panel-pad) py-3">
      <div className={GRID}>
        <div className="min-w-0">
          <div className="[overflow-wrap:anywhere]">
            <span className="text-muted-foreground">{c.provider}</span>{" "}
            <span className="font-mono text-xs">{modelOn(c.provider, c.model)}</span>
          </div>
          <div className="text-xs text-muted-foreground">
            {c.first && "First choice · "}
            {c.configured && !c.first && "Configured first · "}
            {c.rate === null
              ? "No verdicts yet"
              : `${fmt(c.verified)} of ${fmt(c.n)} verified${few ? ", too few to tell" : ""}`}
          </div>
          {c.rate !== null && (
            <div className="font-mono text-xs tabular-nums">
              {pctPrecise(c.rate)}{" "}
              <span className="text-muted-foreground">
                95% {pctPrecise(c.lower)} to {pctPrecise(c.upper)}
              </span>
            </div>
          )}
          {c.reason && <div className="text-xs text-muted-foreground">{c.reason}</div>}
          {!!c.totals?.mismatches && (
            <div className="text-xs text-warning">
              {fmt(c.totals.mismatches)} reported ID mismatches
            </div>
          )}
        </div>

        {c.rate === null ? (
          <span className="text-xs text-muted-foreground">No verdicts</span>
        ) : (
          <div
            role="img"
            aria-label={`Verified ${pctPrecise(c.rate)}, 95% range ${pctPrecise(c.lower)} to ${pctPrecise(c.upper)}, from ${c.n} verdicts`}
            className="relative h-5"
          >
            <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-border/60" />
            <span
              aria-hidden
              className={cn("absolute top-[9px] h-0.5 rounded-full", fill)}
              style={{ left: at(c.lower), width: `calc(${at(c.upper)} - ${at(c.lower)})` }}
            />
            <span
              aria-hidden
              className={cn(
                "absolute top-[5px] size-2.5 -translate-x-1/2 rounded-full",
                few ? "border-2 border-muted-foreground bg-card" : fill,
              )}
              style={{ left: at(c.rate) }}
            />
          </div>
        )}

        <div className="md:text-right">
          <Cell>Per verified claim</Cell>
          {cost ? (
            <>
              <span className="font-mono text-sm tabular-nums">{cost.value}</span>{" "}
              <span className="text-xs text-muted-foreground md:block">{cost.unit}</span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">Cost unknown</span>
          )}
        </div>
        <div className="font-mono text-sm tabular-nums md:text-right">
          <Cell>P50 / P95</Cell>
          {c.timing ? (
            `${(c.timing.p50 / 1000).toFixed(1)}s / ${(c.timing.p95 / 1000).toFixed(1)}s`
          ) : (
            <span className="font-sans text-xs text-muted-foreground">
              {fmt(c.firstSamples)} first calls, too few to compare
            </span>
          )}
        </div>
        <div className="font-mono text-sm tabular-nums md:text-right">
          <Cell>Timeouts</Cell>
          {c.timing ? (
            pctPrecise(c.timing.timeoutRate)
          ) : (
            <span className="text-muted-foreground">–</span>
          )}
        </div>
      </div>
      <Btn
        variant="quiet"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        aria-label={`Measurement for ${c.provider} ${modelOn(c.provider, c.model)}`}
        onClick={() => setOpen((o) => !o)}
        className="mt-1 -ml-2 text-xs text-muted-foreground"
      >
        {open ? "Hide measurement" : "Measurement"}
      </Btn>
      {open && <Measurement id={detailsId} c={c} />}
    </li>
  );
}

/** What the cost and timings rest on: how much was measured, and the token counts behind it. */
function Measurement({ id, c }: { id: string; c: RouteCandidateRow }) {
  const t = c.totals;
  const per = (n: number) => fmt(Math.round(n / c.verified));
  const rows: [string, React.ReactNode][] = [];
  if (t?.sent) {
    rows.push([
      "Measured calls",
      <>
        {fmt(t.measured)} of {fmt(t.sent)} ({pctPrecise(t.coverage)})
        {t.coverage < MIN_MEASURED_SHARE && (
          <span className="text-warning">, a switch needs {pctPrecise(MIN_MEASURED_SHARE)}</span>
        )}
      </>,
    ]);
    if (t.estimated > 0) rows.push(["Estimated calls", fmt(t.estimated)]);
    if (t.unknown) rows.push(["Calls missing usage", fmt(t.unknown)]);
  }
  if (t && c.verified > 0) {
    rows.push(["Tokens per verified claim, in / out", `${per(t.input)} / ${per(t.output)}`]);
    rows.push(["Weighted, in / out", `${per(t.weightedInput)} / ${per(t.weightedOutput)}`]);
  }
  if (c.quota)
    rows.push([
      "Share of the weekly quota in the window",
      `In ${(100 * c.quota.input).toPrecision(3)}%, out ${(100 * c.quota.output).toPrecision(3)}%, ${c.quota.binding} binds`,
    ]);
  rows.push(["Successful first calls", fmt(c.timing?.successes ?? c.firstSamples)]);
  return (
    <dl
      id={id}
      className="mt-2 grid gap-x-6 gap-y-1 rounded-md bg-secondary px-3 py-2 text-xs sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]"
    >
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="m-0 font-mono tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
