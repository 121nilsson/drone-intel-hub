import { BudgetPanel } from "./budget-panel";
import { AttemptPanel } from "./attempt-panel";
import { Link } from "@tanstack/react-router";
import { PageTitle } from "@/shared/ui/primitives";
import { JobStatusPanel } from "@/shared/ui/job-status-panel";
import { BackupPanel } from "./backup-panel";
import { CostPanel } from "./cost-panel";
import { MediaPanel } from "./media-panel";
import { NotifyLine } from "./notify-line";
import { SourceHealthPanel } from "./source-health-panel";
import { SwitchesPanel } from "./switches-panel";
import { PageLinks } from "./explain";

/**
 * Whether the engine is running: which loops are switched on, when each job last ran and what it
 * said, what the AI work costs against its daily ceilings, which sources fail to fetch, and whether
 * the backups would restore.
 * Read-only. What the loops decided is on the Ledger page; how well the checks are measured is on
 * the Autonomy page.
 */
import { ContextChart } from "@/shared/ui/charts/context-chart";
export function OperationsPage() {
  return (
    <div className="space-y-6">
      <PageTitle subtitle="Whether the engine is running: which loops are on, when each job last ran, what the AI work costs, which sources fail, and whether the backups restore. Nothing here changes a setting.">
        Operations
      </PageTitle>

      <PageLinks>
        <Link to="/ai-performance">AI performance &amp; budget →</Link>
        <a href="#switches">Switches</a>
        <a href="#jobs">Jobs</a>
        <a href="#cost">Tokens and cost</a>
        <a href="#images">Images</a>
        <a href="#source-health">Source fetch health</a>
        <a href="#backups">Backups and health</a>
        <Link to="/ledger">Ledger: what it decided →</Link>
        <Link to="/autonomy">Autonomy: how it is checked →</Link>
      </PageLinks>

      <NotifyLine />

      <div id="switches" className="scroll-mt-20">
        <SwitchesPanel />
      </div>
      <div id="jobs" className="scroll-mt-20">
        <JobStatusPanel />
      </div>
      <div id="cost" className="scroll-mt-20">
        <CostPanel />
      </div>
      <BudgetPanel />
      <AttemptPanel />
      <div id="images" className="scroll-mt-20">
        <MediaPanel />
        <ContextChart id={51} label="Image budgets" />
      </div>
      <div id="source-health" className="scroll-mt-20">
        <SourceHealthPanel />
      </div>
      <div id="backups" className="scroll-mt-20">
        <BackupPanel />
      </div>
    </div>
  );
}
