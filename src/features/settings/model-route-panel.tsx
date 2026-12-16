import { MIN_MEASURED_SHARE } from "@/entities/ops/route-performance";
import { useEffect, useState } from "react";
import type { ModelRouteReport, RouteCandidateRow } from "@/shared/contracts/model-route-report";
import { fetchModelRouteReport } from "@/shared/infra/autonomy/model-route-report.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pctPrecise } from "@/shared/ui/format";
import { Panel, Tag } from "@/shared/ui/primitives";

/**
 * Which configured model each extraction tier tries first, and the numbers behind it: verified
 * rate with its n and bounds, and cost per verified claim, over the last 30 days. The system
 * chooses (evaluation:routes) from exactly these and can only reorder what the environment sets.
 */

const cost = (c: RouteCandidateRow["cost"]) =>
  c === null
    ? "unknown"
    : c.unit === "quota"
      ? (c.value * 100).toPrecision(4) + "% of a week"
      : c.unit === "usd"
        ? `$${c.value.toFixed(4)}`
        : `${Math.round(c.value).toLocaleString("en")} tokens`;

const columns: readonly Column<RouteCandidateRow>[] = [
  {
    id: "pair",
    header: "Provider and model",
    className: "break-all font-mono text-xs",
    cell: (c) => (
      <>
        {c.provider} / {c.model}
        {c.configured && (
          <Tag tone="default" className="ml-2">
            configured first
          </Tag>
        )}
        {c.first && (
          <Tag tone="accent" className="ml-2">
            first
          </Tag>
        )}
        <span className="block text-muted-foreground">{c.reason}</span>
        {!!c.totals?.mismatches && (
          <span className="block text-accent">{c.totals.mismatches} reported ID mismatches</span>
        )}
      </>
    ),
  },
  {
    id: "rate",
    header: "Verified",
    align: "right",
    className: "font-mono text-xs",
    cell: (c) =>
      c.rate === null ? (
        <span className="text-muted-foreground">no verdicts</span>
      ) : (
        <>
          {pctPrecise(c.rate)} ({c.verified}/{c.n})
          <span className="block text-2xs text-muted-foreground">
            95% {pctPrecise(c.lower)} to {pctPrecise(c.upper)}
          </span>
        </>
      ),
  },
  {
    id: "cost",
    header: "Per verified claim",
    align: "right",
    className: "font-mono text-xs",
    cell: (c) => (
      <>
        {cost(c.cost)}
        {!!c.totals?.sent && (
          <span className="block text-2xs text-muted-foreground">
            {c.totals.measured}/{c.totals.sent} measured ({pctPrecise(c.totals.coverage)})
            {c.totals.estimated > 0 && (
              <span className="block text-accent">
                Includes {c.totals.estimated} estimated calls
              </span>
            )}
            {c.totals.coverage < MIN_MEASURED_SHARE && (
              <span className="block text-accent">
                Selection needs {pctPrecise(MIN_MEASURED_SHARE)} measured
              </span>
            )}
          </span>
        )}
        {c.totals && c.verified > 0 && (
          <span className="block text-2xs text-muted-foreground">
            Raw in / out {Math.round(c.totals.input / c.verified)} /{" "}
            {Math.round(c.totals.output / c.verified)}
            <br />
            Weighted in / out {Math.round(c.totals.weightedInput / c.verified)} /{" "}
            {Math.round(c.totals.weightedOutput / c.verified)}
          </span>
        )}
        {!!c.totals?.unknown && (
          <span className="block text-accent">{c.totals.unknown} calls missing usage</span>
        )}
        {c.quota && (
          <span className="block text-2xs">
            Window share of weekly quota
            <br />
            In {(100 * c.quota.input).toPrecision(3)}% · Out {(100 * c.quota.output).toPrecision(3)}
            %<br />
            Binding direction · {c.quota.binding}
          </span>
        )}
      </>
    ),
  },
  {
    id: "time",
    header: "P50 / P95",
    align: "right",
    className: "font-mono text-xs",
    cell: (c) => (
      <>
        {c.timing ? (
          <>
            {(c.timing.p50 / 1000).toFixed(1)}s / {(c.timing.p95 / 1000).toFixed(1)}s
            <span className="block">{pctPrecise(c.timing.timeoutRate)} timeouts</span>
          </>
        ) : (
          "Insufficient overlap"
        )}
        <span className="block text-2xs text-muted-foreground">
          {c.timing?.successes ?? c.firstSamples} successful first calls
        </span>
      </>
    ),
  },
];

export function ModelRoutePanel() {
  const [report, setReport] = useState<ModelRouteReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Deferred so a transport that fails synchronously still lands in the error state.
    Promise.resolve()
      .then(() => fetchModelRouteReport())
      .then(
        (r) => {
          if (!cancelled) setReport(r);
        },
        (e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : String(e));
        },
      );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Panel
      title="Extraction model choice"
      right={
        report && (
          <Tag tone={report.enabled ? "accent" : "default"}>
            {report.enabled ? "system chooses" : "switched off"}
          </Tag>
        )
      }
    >
      <div className="space-y-4">
        {error && <p className="text-xs text-destructive">Could not load: {error}</p>}
        {!report && !error && <p className="text-xs text-muted-foreground">Loading.</p>}
        {report && report.tiers.length === 0 && (
          <p className="text-xs text-muted-foreground">
            No database is configured, so no verdicts are kept and the configured order applies.
          </p>
        )}
        {report?.tiers.map((t) => (
          <div key={t.tier} className="space-y-2">
            <h3 className="text-sm font-medium">{t.tier === "tier1" ? "Tier 1" : "Tier 2"}</h3>
            <DataTable
              bare
              label={`${t.tier} candidates`}
              columns={columns}
              rows={t.candidates}
              rowKey={(c) => `${c.provider}/${c.model}`}
            />
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              First choice · {t.why}. Credited {t.attribution.attributed} claims (
              {t.attribution.inferred ?? 0} inferred from legacy records). Excluded{" "}
              {t.attribution.unknown} without a known producer, {t.attribution.unmatched} ambiguous
              or outside this chain, {t.attribution.otherTier} read in the other tier.
            </p>
          </div>
        ))}
        {report && (
          <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
            {report.enabled
              ? `${Math.round(report.explorationShare * 100)}% of extraction calls try the next candidate first, so a fallback earns evidence. The second reader, the jury, controls and translation never do. `
              : "Nothing explores and no stored route is read while the switch is off. "}
            A challenger replaces the first pair only with at least 200 verified-or-not verdicts on
            each side in {report.windowDays} days, a verified rate that is not worse, and at least
            15% lower cost per verified claim or comparable cost with clearly better quality or 20%
            lower median latency. Timings use the first model’s input size mix and require 100
            successful first calls per side, with no worse P95 or timeout rate. It only reorders the
            providers and models set in the environment, and is taken back when its pair becomes
            ineligible, its rate falls more than 3 points or a latency advantage disappears on fresh
            samples.
          </p>
        )}
      </div>
    </Panel>
  );
}
