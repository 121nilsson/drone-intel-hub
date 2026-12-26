import { useMemo } from "react";
import { useDrones } from "@/shared/infra/use-services";
import { dateTime, pct } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import { cn } from "@/lib/utils";
import { readerCounts } from "./reader-counts";
import { SplitBar } from "./split-bar";
import { useChallenger, useControls, useVerifierPaths } from "./use-autonomy-status";
import { uncertainWaits, WAIT } from "./uncertain-claims";
import { Explain } from "@/shared/ui/explain";
import { pathStatus } from "./verifier-paths-view";

/**
 * The chain a claim passes, each step with its one number and whether it acts, and what the claims
 * it could not settle wait for. The sections below hold the detail; these read the same answers
 * (use-autonomy-status.ts).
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

/** The uncertain claims by what settles them, so the largest number on the page is not a riddle. */
function Waits() {
  const drones = useDrones();
  const waits = useMemo(() => uncertainWaits(drones), [drones]);
  if (!waits.length) return null;
  return (
    <div className="mt-4 space-y-2">
      <h3 className="text-sm font-medium">What the uncertain claims wait for</h3>
      <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {waits.map(({ wait, n }) => (
          <li key={wait} className="flex items-baseline gap-2">
            <span className="w-12 shrink-0 text-right font-mono tabular-nums">{fmt(n)}</span>
            <span className={WAIT[wait].settled ? "text-muted-foreground" : undefined}>
              {WAIT[wait].label}
            </span>
          </li>
        ))}
      </ul>
      <Explain summary="What each of these means">
        <dl className="space-y-1.5">
          {waits.map(({ wait }) => (
            <div key={wait}>
              <dt className="inline font-medium text-foreground">{WAIT[wait].label}:</dt>{" "}
              <dd className="inline">{WAIT[wait].what}.</dd>
            </div>
          ))}
        </dl>
      </Explain>
    </div>
  );
}

export interface ChainCoverage {
  /** Machine claims no check has looked at yet. */
  unverified: number;
  /** Claims an analyst entered, which no check rules on. */
  analyst: number;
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
          <span className="text-muted-foreground">
            machine claims checked
            {coverage.unverified ? `, ${fmt(coverage.unverified)} not yet` : ""}
            {coverage.analyst ? `; ${fmt(coverage.analyst)} more entered by an analyst` : ""}
          </span>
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
          uncertain, shown as unconfirmed until something settles them
        </li>
      </ul>
      <Waits />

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
