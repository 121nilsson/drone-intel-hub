import { pct, pctPrecise } from "@/shared/ui/format";
import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAttached, useDrones, useServices } from "@/shared/infra/use-services";
import { Btn, Loading, PageFigures, PageTitle, Panel } from "@/shared/ui/primitives";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SectionNav } from "@/shared/ui/section-nav";
import { SourceRef } from "@/shared/ui/links";
import { splitSourceLabel } from "@/shared/ui/source-label";
import { Figures, Stat } from "./stat";
import { ChainOverview, ErrorBudgets } from "./autonomy-overview";
import { useProbeReport } from "./use-autonomy-status";
import { verificationReport } from "@/shared/infra/verification/run";
import { SecondReaderPanel } from "./second-reader-panel";
import { VerifierControlsPanel } from "./verifier-controls-panel";
import { VerifierPathsPanel } from "./verifier-paths-panel";
import { PromptVersionPanel } from "./prompt-version-panel";
import { ProbePanel } from "./probe-panel";
import { ExternalAnswersPanel } from "./external-answers-panel";
import { ChallengerPanel } from "./challenger-panel";
import { FinderPanel } from "./finder-panel";
import { Explain } from "./explain";
import type {
  VerificationExceptionRow,
  VerificationRunReport,
} from "@/shared/contracts/verification";

/**
 * What the engine checks before a claim counts, and how well the checks are measured.
 *
 * Read-only except for two controls: running the deterministic verifier and the second reader.
 * Nothing here approves or rejects a claim. The deterministic verdicts act in consensus: a rejected
 * claim is not counted, and an uncertain one never adds to a confirmed value and is shown as
 * unconfirmed (claimCounts, claimGrade). The second reader confirms or objects where its controls
 * earn it a vote. Every score is reported next to how many claims it was measured over.
 *
 * What the engine did is on the Ledger page; whether its loops are on, when they ran and what they
 * cost is on the Operations page. They were one page, and it had no end.
 */

/** Rows of "Claims to look at" shown before the reader asks for the rest. */
const EXCEPTIONS_SHOWN = 10;

import { ContextChart } from "@/shared/ui/charts/context-chart";

const SECTIONS = [
  { id: "chain", label: "The chain" },
  { id: "budgets", label: "Error budgets" },
  { id: "verification", label: "Verification" },
  { id: "second-reader", label: "Second reader" },
  { id: "controls", label: "Controls" },
  { id: "verifier-paths", label: "Verifier paths" },
  { id: "challenger", label: "Challenger" },
  { id: "known-answers", label: "Known answers" },
  { id: "finders", label: "Who found errors" },
  { id: "prompt-versions", label: "Prompt versions" },
  { id: "exceptions", label: "Claims to look at" },
] as const;

/** Two claims can match in every field (one post read twice), so a row keeps its place as key. */
type ExceptionRow = VerificationExceptionRow & { key: string };

function ExceptionSource({ e }: { e: ExceptionRow }) {
  const { name, url } = splitSourceLabel(e.source);
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
      <SourceRef source={name} href={url} className="max-w-full" />
      <span className="font-mono whitespace-nowrap">{e.date.slice(0, 10) || "No date"}</span>
      <span className="whitespace-nowrap @4xl/table:hidden">
        {e.independentSources} outlet{e.independentSources === 1 ? "" : "s"}
      </span>
    </span>
  );
}

const exceptionColumns: readonly Column<ExceptionRow>[] = [
  {
    id: "claim",
    header: "System and attribute",
    cell: (e) => (
      <>
        {e.droneName} <span className="text-muted-foreground">· {e.specLabel}</span>
      </>
    ),
  },
  {
    id: "value",
    header: "Value",
    inCard: "aside",
    cell: (e) => e.value,
    cardCell: (e) => <span className="font-mono text-sm">{e.value}</span>,
    className: "font-mono",
  },
  {
    id: "why",
    header: "Why it did not pass",
    inCard: "line",
    cell: (e) => (
      <>
        <span className={e.state === "rejected" ? "text-destructive" : "text-muted-foreground"}>
          {e.state === "rejected" ? "Rejected" : "Uncertain"}
        </span>
        {e.detail && <span className="text-muted-foreground"> · {e.detail}</span>}
      </>
    ),
  },
  {
    id: "source",
    header: "Source",
    inCard: "line",
    className: "min-w-40",
    // One line: the address is there to recognise the outlet and to open it, not to be read out.
    cell: (e) => <ExceptionSource e={e} />,
  },
  {
    id: "outlets",
    header: "Outlets",
    inCard: "none",
    cell: (e) => e.independentSources,
    align: "right",
    className: "font-mono",
  },
  {
    id: "open",
    header: <span className="sr-only">Open</span>,
    inCard: "line",
    cell: (e) => (
      <Link
        to="/systems/$id"
        params={{ id: e.droneId }}
        className="text-xs whitespace-nowrap text-primary hover:underline"
        aria-label={`Open ${e.droneName}`}
      >
        Open →
      </Link>
    ),
  },
];

export function AutonomyPage() {
  const svc = useServices();
  const drones = useDrones();
  const attached = useAttached();
  const [report, setReport] = useState<VerificationRunReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [allExceptions, setAllExceptions] = useState(false);

  // The stored coverage, computed without a run, so the page is honest the moment it opens.
  const stored = useMemo(
    () =>
      verificationReport(drones, {
        at: new Date().toISOString(),
        checked: 0,
        changed: 0,
        missingText: 0,
      }),
    [drones],
  );
  const view = report ?? stored;
  const { coverage } = view;
  const machineClaims = coverage.checked + coverage.unverified;

  const probes = useProbeReport().data?.summary.total;
  const exceptions = allExceptions ? view.exceptions : view.exceptions.slice(0, EXCEPTIONS_SHOWN);

  const run = async () => {
    setBusy(true);
    try {
      const r = await svc.verification.run();
      setReport(r);
      toast.success(
        `Checked ${r.checked} claim(s); ${r.changed} entry(ies) updated, ${r.missingText} without source text.`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // A link to a section can open the page before its sections exist.
  useEffect(() => {
    if (!attached || !window.location.hash) return;
    const frame = requestAnimationFrame(() =>
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [attached]);

  // Until the store attaches, every share would read "0 % of 0" and the panels would say there is
  // no server database.
  if (!attached) return <Loading label="Loading autonomy…" />;

  return (
    <div className="space-y-6">
      <PageTitle
        subtitle={
          <>
            What the engine checks before a claim counts, and how well each check is measured.
            Nothing here waits for a person; nothing a person decided is overruled.
            <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <Link to="/ledger" className="hover:text-foreground">
                Ledger: what it decided →
              </Link>
              <Link to="/operations" className="hover:text-foreground">
                Operations: switches, jobs, cost →
              </Link>
              <Link to="/ai-performance" className="hover:text-foreground">
                AI performance and budget →
              </Link>
            </span>
          </>
        }
        aside={
          <PageFigures
            items={[
              {
                label: "Claims decided",
                value: (
                  <>
                    {pct(view.decided)}{" "}
                    <span className="text-sm text-muted-foreground">
                      of {coverage.checked.toLocaleString("en-US")}
                    </span>
                  </>
                ),
              },
              {
                label: "Known answers wrong",
                value:
                  probes && probes.checks ? (
                    <>
                      <span
                        className={
                          probes.status === "over" && !probes.short ? "text-destructive" : undefined
                        }
                      >
                        {probes.wrongUnits} of {probes.units}
                      </span>{" "}
                      <span className="text-sm text-muted-foreground">
                        {probes.status === "too_few"
                          ? "posts, too few to tell"
                          : `posts, bound ${pctPrecise(probes.bound)}`}
                      </span>
                    </>
                  ) : (
                    "—"
                  ),
              },
              { label: "Claims to look at", value: view.exceptionCount.toLocaleString("en-US") },
            ]}
          />
        }
      >
        Autonomy
      </PageTitle>
      <SectionNav sections={SECTIONS} label="Sections of the Autonomy page" />
      <ContextChart id={35} label="Decision survival" />

      <ChainOverview
        coverage={coverage}
        decided={view.decided}
        medianSources={view.medianIndependentSources}
        ranAt={view.ran ? view.at : null}
      />
      <ErrorBudgets />

      <Panel
        id="verification"
        title="Deterministic verification"
        right={
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {view.ran
                ? `Last run ${view.at.slice(11, 16)}, ${view.changed} entries updated`
                : "Not run on this visit"}
            </span>
            <Btn size="sm" onClick={run} disabled={busy}>
              {busy ? "Checking…" : "Run verification"}
            </Btn>
          </div>
        }
      >
        <p className="text-xs text-muted-foreground">
          Four checks that need no model and no person. A claim that fails one is rejected and not
          counted; one the checks cannot settle is uncertain and shown as unconfirmed.
        </p>
        <div className="mt-2 mb-4">
          <Explain>
            <p>
              The checks: the quoted evidence is in the source post, the figure is measured in the
              unit the attribute uses, it is physically plausible, and the sentence carrying the
              evidence names the system it was filed under. A claim that fails one is{" "}
              <em>rejected</em>: the source or the arithmetic contradicts it. A claim whose checks
              cannot run, or whose sentence names no system, is <em>uncertain</em>. Neither is sent
              to a person to approve.
            </p>
            <p>
              These checks show the extractor read the post correctly, not that the post is right.
              They act in consensus: a rejected claim is not counted, and an uncertain one is shown
              as unconfirmed unless the second reader, where its controls earn it a vote, finds it
              in the post. Nothing waits for a person; the{" "}
              <Link to="/audit" className="underline">
                Audit
              </Link>{" "}
              page is an optional spot check.
            </p>
            <p>
              Coverage is reported next to the score on purpose: {pct(view.decided)} decided over{" "}
              {coverage.checked} checked claim(s) is the whole claim the number makes.
            </p>
          </Explain>
        </div>

        <Figures cols={4} className="-mb-(--panel-pad)">
          <Stat
            flat
            label="Checked"
            value={coverage.checked.toLocaleString("en-US")}
            hint={
              coverage.unverified
                ? `of ${machineClaims} machine claims, ${coverage.unverified} not yet checked; plus ${coverage.analyst} analyst`
                : `every machine claim, plus ${coverage.analyst} analyst`
            }
          />
          <Stat
            flat
            label="Decided"
            value={pct(view.decided)}
            hint={`${coverage.verified} verified, ${coverage.rejected} rejected`}
          />
          <Stat
            flat
            label="Uncertain"
            value={coverage.uncertain.toLocaleString("en-US")}
            hint="shown as unconfirmed; never adds to a confirmed value"
          />
          <Stat
            flat
            label="Independent sources"
            value={`${view.medianIndependentSources}`}
            hint="median across verified claims"
          />
        </Figures>
      </Panel>

      <div id="second-reader" className="scroll-mt-20">
        <SecondReaderPanel />
      </div>

      <div id="controls" className="scroll-mt-20">
        <VerifierControlsPanel />
      </div>

      <div id="verifier-paths" className="scroll-mt-20">
        <VerifierPathsPanel />
      </div>

      <div id="challenger" className="scroll-mt-20">
        <ChallengerPanel />
      </div>

      <div id="known-answers" className="scroll-mt-20 space-y-6">
        <ProbePanel />
        <ExternalAnswersPanel />
      </div>

      <div id="finders" className="scroll-mt-20">
        <FinderPanel />
      </div>

      <div id="prompt-versions" className="scroll-mt-20">
        <PromptVersionPanel />
      </div>

      <Panel
        id="exceptions"
        title="Claims to look at"
        right={
          <span className="text-xs text-muted-foreground">
            {view.exceptionCount.toLocaleString("en-US")} rejected or uncertain
            {exceptions.length < view.exceptionCount ? `, showing ${exceptions.length}` : ""}
          </span>
        }
      >
        {view.exceptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing rejected or uncertain. {coverage.checked === 0 ? "Run the verifier first." : ""}
          </p>
        ) : (
          <>
            <DataTable
              bare
              tableFrom="4xl"
              label="Claims to look at"
              columns={exceptionColumns}
              rows={exceptions.map((e, i) => ({ ...e, key: `${i}|${e.droneId}|${e.specKey}` }))}
              rowKey={(e) => e.key}
            />
            {view.exceptions.length > EXCEPTIONS_SHOWN && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <Btn size="sm" variant="ghost" onClick={() => setAllExceptions((v) => !v)}>
                  {allExceptions
                    ? `Show the first ${EXCEPTIONS_SHOWN}`
                    : `Show all ${view.exceptions.length}`}
                </Btn>
                {view.truncated && allExceptions && (
                  <span className="text-xs text-muted-foreground">
                    of {view.exceptionCount}; the rest are on each system&apos;s page
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}
