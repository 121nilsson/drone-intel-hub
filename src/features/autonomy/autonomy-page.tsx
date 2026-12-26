import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import type { VerificationRunReport } from "@/shared/contracts/verification";
import { useAttached, useDrones, useServices } from "@/shared/infra/use-services";
import { verificationReport } from "@/shared/infra/verification/run";
import { ContextChart } from "@/shared/ui/charts/context-chart";
import { pct, pctPrecise } from "@/shared/ui/format";
import { Btn, Loading, PageFigures, PageTitle, Panel } from "@/shared/ui/primitives";
import { SectionNav } from "@/shared/ui/section-nav";
import { ChainOverview } from "./autonomy-overview";
import { ChallengerPanel } from "./challenger-panel";
import { ErrorBudgets } from "./error-budgets";
import { auditRates, chainRates, type ErrorRate } from "./error-rates";
import { Explain } from "@/shared/ui/explain";
import { ExternalAnswersPanel } from "./external-answers-panel";
import { FinderPanel } from "./finder-panel";
import { OpenClaims } from "./open-claims";
import { ProbePanel } from "./probe-panel";
import { PromptVersionPanel } from "./prompt-version-panel";
import { ReaderAgreement } from "./reader-agreement";
import { SecondReaderPanel } from "./second-reader-panel";
import { SectionFold } from "./section-fold";
import { useAuditStatus, useProbeReport } from "./use-autonomy-status";
import { useOpenSections } from "./use-open-sections";
import { VerifierControlsPanel } from "./verifier-controls-panel";
import { VerifierPathsPanel } from "./verifier-paths-panel";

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

const SECTIONS = [
  { id: "budgets", label: "Error budgets" },
  { id: "chain", label: "The chain" },
  { id: "verification", label: "Verification" },
  { id: "second-reader", label: "Second reader" },
  { id: "controls", label: "Controls" },
  { id: "verifier-paths", label: "Verifier paths" },
  { id: "challenger", label: "Challenger" },
  { id: "known-answers", label: "Known answers" },
  { id: "finders", label: "Who found errors" },
  { id: "prompt-versions", label: "Prompt versions" },
  { id: "exceptions", label: "Open claims" },
] as const;

/** One rate as a page figure: wrong of checked, with its bound; words while there is none. */
function RateFigure({
  rate,
  loaded,
  error,
  none,
}: {
  rate: ErrorRate | undefined;
  loaded: boolean;
  error: string | null;
  none: string;
}) {
  const muted = "text-sm text-muted-foreground";
  if (!rate)
    return (
      <span className={muted}>{loaded ? none : error ? "could not be read" : "loading…"}</span>
    );
  return (
    <>
      <span className={rate.state === "over" ? "text-destructive" : undefined}>
        {rate.errors} of {rate.of}
      </span>{" "}
      <span className={muted}>
        {rate.bound === null
          ? rate.verdict
          : `at most ${pctPrecise(rate.bound)}, budget ${pct(rate.budget)}`}
      </span>
    </>
  );
}

/** `extra` is a last section another feature supplies from the route. */
export function AutonomyPage({
  extra,
}: {
  extra?: { id: string; label: string; content: ReactNode };
} = {}) {
  const svc = useServices();
  const drones = useDrones();
  const attached = useAttached();
  const [report, setReport] = useState<VerificationRunReport | null>(null);
  const [busy, setBusy] = useState(false);
  const sections = useOpenSections();
  const navigation = useMemo(() => (extra ? [...SECTIONS, extra] : SECTIONS), [extra]);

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
  const audit = useAuditStatus();
  const probes = useProbeReport();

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
    // The header (61 or 67 px) and the section menu (42 px) are both sticky.
    <div className="space-y-6 [--panel-scroll-offset:calc(var(--app-header-height)+56px)]">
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
                label: "Verified claims found wrong",
                value: (
                  <RateFigure
                    rate={auditRates(audit.data)[0]}
                    loaded={!!audit.data}
                    error={audit.error}
                    none={audit.data?.available ? "none audited yet" : "no server database"}
                  />
                ),
              },
              {
                label: "Known answers wrong",
                value: (
                  <RateFigure
                    rate={chainRates(probes.data?.summary.total)[0]}
                    loaded={!!probes.data}
                    error={probes.error}
                    none="none probed yet"
                  />
                ),
              },
              {
                label: "Claims decided",
                value: coverage.checked ? (
                  <>
                    {pct(view.decided)}{" "}
                    <span className="text-sm text-muted-foreground">
                      of {coverage.checked.toLocaleString("en-US")}
                    </span>
                  </>
                ) : (
                  <span className="text-sm text-muted-foreground">none checked yet</span>
                ),
              },
            ]}
          />
        }
      >
        Autonomy
      </PageTitle>
      <SectionNav sections={navigation} label="Sections of the Autonomy page" />

      <ErrorBudgets onOpen={sections.show} />
      <ContextChart id={35} label="Decision survival" />
      <ChainOverview
        coverage={coverage}
        decided={view.decided}
        medianSources={view.medianIndependentSources}
        ranAt={view.ran ? view.at : null}
      />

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
        <div className="mt-2">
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
      </Panel>

      <SectionFold
        id="second-reader"
        title="Second reader in detail"
        description="What it said about the catalogue, what it used today, and how it compares with a person"
        open={sections.open.has("second-reader")}
        onToggle={() => sections.toggle("second-reader")}
      >
        <SecondReaderPanel />
        <ReaderAgreement />
      </SectionFold>

      <SectionFold
        id="controls"
        title="Controls in detail"
        description="Claims with a known answer, per family and language, and where the reader holds a vote"
        open={sections.open.has("controls")}
        onToggle={() => sections.toggle("controls")}
      >
        <VerifierControlsPanel />
      </SectionFold>

      <SectionFold
        id="verifier-paths"
        title="Verifier paths in detail"
        description="Each way the identity check passes a claim, whether it is held, and its release"
        open={sections.open.has("verifier-paths")}
        onToggle={() => sections.toggle("verifier-paths")}
      >
        <VerifierPathsPanel />
      </SectionFold>

      <div id="challenger" className="scroll-mt-(--panel-scroll-offset)">
        <ChallengerPanel />
      </div>

      <div id="known-answers" className="scroll-mt-(--panel-scroll-offset) space-y-6">
        <ProbePanel />
        <ExternalAnswersPanel />
      </div>

      <div id="finders" className="scroll-mt-(--panel-scroll-offset)">
        <FinderPanel />
      </div>

      <div id="prompt-versions" className="scroll-mt-(--panel-scroll-offset)">
        <PromptVersionPanel />
      </div>

      <OpenClaims total={view.exceptionCount} />
      {extra && (
        <div id={extra.id} className="scroll-mt-(--panel-scroll-offset) space-y-6">
          {extra.content}
        </div>
      )}
    </div>
  );
}
