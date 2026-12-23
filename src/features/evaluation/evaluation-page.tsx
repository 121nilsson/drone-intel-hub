import { useEffect, useState } from "react";
import { useDrones } from "@/shared/infra/use-services";
import { CardGrid, PageTitle, Panel, Tag } from "@/shared/ui/primitives";
import type { EvalReport } from "@/shared/infra/evaluation/evaluation";
import { fetchSeedAgreement } from "@/shared/infra/evaluation/evaluation.functions";
import { RulesPanel } from "./rules-panel";
import { AnalystReviewPanel } from "./analyst-review-panel";
import { CorrectionQueue } from "./correction-queue";
import { PendingFixturesPanel } from "./pending-fixtures-panel";
import { Stage } from "./action-list";
import { Kpi } from "./evaluation-kpi";
import { latestResult } from "./latest-result";
import { RunEvaluationPanel } from "./run-evaluation-panel";
import { ReferenceCoveragePanel } from "./reference-coverage-panel";
import { RecallPanel } from "./recall-panel";
import { ScorePanel } from "./score-panel";
import { SeedAgreementPanel, type SeedState } from "./seed-agreement-panel";
import { RegressionTestsPanel } from "./regression-tests-panel";
import { PerKeyPanel } from "./per-key-panel";
import { TestCorpusPanel } from "./test-corpus-panel";
import { useEvaluationHistory } from "./use-evaluation-history";

export function EvaluationPage() {
  const drones = useDrones();
  const [report, setReport] = useState<EvalReport | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [seed, setSeed] = useState<SeedState | null>(null);
  const { recall, reports, keyTrends } = useEvaluationHistory();

  useEffect(() => {
    fetchSeedAgreement()
      .then((s) => setSeed(s))
      .catch(() => {});
  }, []);

  const result =
    recall === "loading" || reports === "loading"
      ? undefined
      : latestResult(
          recall === "failed" ? null : recall.latest,
          reports === "failed" ? undefined : reports[0],
        );

  return (
    <div className="space-y-8">
      <PageTitle subtitle="How much of what exists the catalogue has found, how well the rule-based reader that runs before any AI reads a report, and what each rule changed. The system measures and adjusts itself; nothing here waits for a person.">
        Evaluation
      </PageTitle>
      {result && <p className="max-w-prose text-base">{result}</p>}

      <RecallPanel view={recall} />
      <ScorePanel reports={reports} keyTrends={keyTrends} />

      <Stage
        id="rules"
        title="Rules"
        purpose="A rule changes what the reader reads. The system proposes, tests and activates them itself; the test corpus is what each one is checked against."
      >
        <RulesPanel />
        <TestCorpusPanel />
      </Stage>

      <Stage
        id="measure"
        title="Measure now"
        purpose="The same evaluation on a sample you choose, in more detail. It writes nothing to the catalogue and calls no AI."
      >
        <RunEvaluationPanel
          onReport={(r) => {
            setReport(r);
            setOpenKey(null);
          }}
        />

        {report && (
          <>
            <CardGrid cols={3}>
              <Kpi label="Figures" v={report.summary} />
              <Kpi label="System names" v={report.identity.name} />
              <Kpi label="Catalogue links" v={report.identity.matchId} />
            </CardGrid>

            <ReferenceCoveragePanel report={report} />

            {seed && <SeedAgreementPanel seed={seed} />}

            <Panel title={`Sample: ${report.totalItems} reports`}>
              <div className="flex flex-wrap gap-1.5">
                {(["platform", "outcome", "epoch"] as const).flatMap((dim) =>
                  Object.entries(report.stratification[dim]).map(([k, n]) => (
                    <Tag
                      key={`${dim}-${k}`}
                      tone={dim === "platform" ? "info" : dim === "outcome" ? "default" : "muted"}
                      mono
                    >
                      {k}: {n}
                    </Tag>
                  )),
                )}
              </div>
              {report.topIssues.length > 0 && (
                <ul className="mt-3 space-y-1 font-mono text-xs text-warning">
                  {report.topIssues.map((t) => (
                    <li key={t} className="break-words">
                      · {t}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <RegressionTestsPanel report={report} />

            <PerKeyPanel report={report} openKey={openKey} setOpenKey={setOpenKey} />
          </>
        )}
      </Stage>

      <Stage
        id="override"
        title="You can override"
        purpose="What the system decided by itself and you may see differently. Leaving all of it alone is fine: each part says what happens then."
      >
        <CorrectionQueue drones={drones} />
        <PendingFixturesPanel />
        <AnalystReviewPanel drones={drones} />
      </Stage>
    </div>
  );
}
