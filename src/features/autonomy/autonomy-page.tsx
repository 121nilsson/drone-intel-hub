import { pct } from "@/shared/ui/format";
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useDrones, useServices } from "@/shared/infra/use-services";
import { Btn, CardGrid, ListRow, PageTitle, Panel, Tag } from "@/shared/ui/primitives";
import { Stat } from "./stat";
import { verificationReport } from "@/shared/infra/verification/run";
import { SecondReaderPanel } from "./second-reader-panel";
import { VerifierControlsPanel } from "./verifier-controls-panel";
import { VerifierPathsPanel } from "./verifier-paths-panel";
import { PromptVersionPanel } from "./prompt-version-panel";
import { ProbePanel } from "./probe-panel";
import { ExternalAnswersPanel } from "./external-answers-panel";
import { ChallengerPanel } from "./challenger-panel";
import { FinderPanel } from "./finder-panel";
import { Explain, PageLinks } from "./explain";
import type { VerificationRunReport } from "@/shared/contracts/verification";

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
export function AutonomyPage() {
  const svc = useServices();
  const drones = useDrones();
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

  return (
    <div className="space-y-6">
      <PageTitle subtitle="What the engine checks before a claim counts, and how well those checks are measured. Nothing here is approved by a person; nothing a person decided is overruled.">
        Autonomy
      </PageTitle>
      <ContextChart id={35} label="Decision survival" />

      <PageLinks>
        <Link to="/ai-performance">AI performance &amp; budget →</Link>
        <a href="#verification">Verification</a>
        <a href="#second-reader">Second reader</a>
        <a href="#controls">Controls</a>
        <a href="#verifier-paths">Verifier paths</a>
        <a href="#challenger">Challenger</a>
        <a href="#known-answers">Known answers</a>
        <a href="#finders">Who found the errors</a>
        <a href="#prompt-versions">Prompt versions</a>
        <a href="#exceptions">Claims to look at ({view.exceptionCount})</a>
        <Link to="/ledger">Ledger: what it decided →</Link>
        <Link to="/operations">Operations: switches, jobs, cost →</Link>
      </PageLinks>

      <Panel
        id="verification"
        title="Deterministic verification"
        right={
          <div className="flex items-center gap-2">
            <Tag tone={view.ran ? "success" : "muted"} mono>
              {view.ran ? `last run ${view.at.slice(11, 16)}` : "not run yet"}
            </Tag>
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

        <CardGrid cols={3} className="mt-4">
          <Stat
            label="Checked"
            value={`${coverage.checked}`}
            hint={`of ${machineClaims} machine claims (${coverage.analyst} analyst)`}
          />
          <Stat
            label="Decided"
            value={pct(view.decided)}
            hint={`${coverage.verified} verified · ${coverage.rejected} rejected`}
          />
          <Stat
            label="Uncertain"
            value={`${coverage.uncertain}`}
            hint="shown as unconfirmed; never adds to a confirmed value"
          />
          <Stat
            label="Not yet checked"
            value={`${coverage.unverified}`}
            hint="no verification record"
          />
          <Stat
            label="Independent sources"
            value={`${view.medianIndependentSources}`}
            hint="median across verified claims"
          />
          <Stat
            label="Last run"
            value={view.ran ? `${view.checked}` : "—"}
            hint={view.ran ? `${view.changed} entries updated` : "run to refresh"}
          />
        </CardGrid>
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
        title={`Claims to look at (${view.exceptionCount})`}
        right={
          view.exceptions.length > exceptions.length || view.truncated ? (
            <Tag tone="muted">showing {exceptions.length}</Tag>
          ) : undefined
        }
      >
        {view.exceptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing rejected or uncertain. {coverage.checked === 0 ? "Run the verifier first." : ""}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-border border-t border-border">
              {exceptions.map((e, i) => (
                <ListRow
                  key={`${e.droneId}|${e.specKey}|${i}`}
                  title={
                    <>
                      {e.droneName} <span className="text-muted-foreground">· {e.specLabel}</span>
                    </>
                  }
                  subtitle={
                    <>
                      <span className="font-mono">{e.value}</span> — {e.source} ·{" "}
                      {e.date.slice(0, 10)}
                      {e.detail ? ` · ${e.detail}` : ""}
                    </>
                  }
                  meta={
                    <>
                      <Tag tone={e.state === "rejected" ? "danger" : "muted"} mono>
                        {e.state}
                      </Tag>
                      {e.independentSources > 1 && <Tag mono>{e.independentSources} outlets</Tag>}
                    </>
                  }
                  actions={
                    <Link
                      to="/systems/$id"
                      params={{ id: e.droneId }}
                      className="font-mono text-xs text-primary hover:underline"
                    >
                      Open →
                    </Link>
                  }
                />
              ))}
            </ul>
            {view.exceptions.length > EXCEPTIONS_SHOWN && (
              <div className="mt-3">
                <Btn size="sm" variant="ghost" onClick={() => setAllExceptions((v) => !v)}>
                  {allExceptions
                    ? `Show the first ${EXCEPTIONS_SHOWN}`
                    : `Show all ${view.exceptions.length}`}
                </Btn>
                {view.truncated && allExceptions && (
                  <span className="ml-2 text-xs text-muted-foreground">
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
