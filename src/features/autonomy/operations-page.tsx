import { Link } from "@tanstack/react-router";
import { ContextChart } from "@/shared/ui/charts/context-chart";
import { JobStatusView } from "@/shared/ui/job-status-panel";
import { needsAttention, useJobStatus } from "@/shared/ui/use-job-status";
import { shortCount } from "@/shared/ui/format";
import { PageFigures, PageTitle } from "@/shared/ui/primitives";
import { SectionNav } from "@/shared/ui/section-nav";
import { BackupPanel } from "./backup-panel";
import { nearCeilings } from "./ceilings";
import { CeilingsPanel } from "./ceilings-panel";
import { CostPanel } from "./cost-panel";
import { EntryKindPanel } from "./entry-kind-panel";
import { IncidentReaderPanel } from "./incident-reader-panel";
import { JunkFilterPanel } from "./junk-filter-panel";
import { KindCheckPanel } from "./kind-check-panel";
import { MediaPanel } from "./media-panel";
import { ReplyItemsPanel } from "./reply-items-panel";
import { SourceHealthPanel } from "./source-health-panel";
import { SwitchesPanel } from "./switches-panel";
import { useCostReport, useOpsStatus, useSwitches } from "./use-operations-status";

/**
 * Whether the engine is running: which loops are switched on, when each job last ran and what it
 * said, what the AI work costs against its daily ceilings, which sources fail to fetch, and whether
 * the backups would restore. Read-only but for the buttons of the incident
 * reader and of the readers that say what an entry is. What the loops decided
 * is on the Ledger page, how well the checks are measured on the Autonomy page, and what the
 * providers and models have left on the AI performance page.
 */

const CEILINGS = { id: "ceilings", label: "Daily ceilings" };
const BEFORE = [
  { id: "jobs", label: "Jobs" },
  { id: "incident-reading", label: "Incident reading" },
  { id: "junk-filter", label: "Junk filter" },
  { id: "kind-check", label: "Kind check" },
  { id: "entry-kind", label: "What each entry is" },
  { id: "switches", label: "Switches" },
];
const AFTER = [
  { id: "reading", label: "What reading lost" },
  { id: "cost", label: "Tokens and cost" },
  { id: "images", label: "Images" },
  { id: "source-health", label: "Source health" },
  { id: "backups", label: "Backups and alerts" },
];
const SECTIONS = [...BEFORE, CEILINGS, ...AFTER];
/** The order once a ceiling is nearly used up: work is about to stop, so it comes first. */
const CEILINGS_FIRST = [CEILINGS, ...BEFORE, ...AFTER];

function hoursAgo(iso: string): string {
  const h = (Date.now() - Date.parse(iso)) / 3_600_000;
  if (h < 1) return `${Math.max(0, Math.round(h * 60))} min ago`;
  return h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
}

function Figures({ jobs }: { jobs: ReturnType<typeof useJobStatus> }) {
  const switches = useSwitches().data;
  const cost = useCostReport().data;
  const ops = useOpsStatus().data;
  const attention = jobs.jobs?.filter(needsAttention).length;
  const off = switches?.switches.filter(
    (s) => !s.on && s.button?.offBecause !== "unreadable",
  ).length;
  const today = cost?.windows[1]?.reduce((n, r) => n + r.input + r.output, 0);
  const restored = ops?.backups.standing.lastVerified;
  const muted = "text-sm text-muted-foreground";
  return (
    <PageFigures
      items={[
        {
          label: "Jobs to look at",
          value:
            attention === undefined ? (
              "—"
            ) : (
              <>
                <span className={attention ? "text-warning" : undefined}>{attention}</span>{" "}
                <span className={muted}>of {jobs.jobs!.length}</span>
              </>
            ),
        },
        {
          label: "Switches off",
          value:
            off === undefined ? (
              "—"
            ) : (
              <>
                <span className={off ? "text-warning" : undefined}>{off}</span>{" "}
                <span className={muted}>of {switches!.switches.length}</span>
              </>
            ),
        },
        {
          label: "Tokens today",
          value:
            cost?.today === null ? "no database" : today === undefined ? "—" : shortCount(today),
        },
        {
          label: "Newest backup that restored",
          value: !ops ? (
            "—"
          ) : ops.health.db === "none" ? (
            <span className="text-sm text-muted-foreground">no database</span>
          ) : ops.backups.unavailable ? (
            <span className="text-sm text-muted-foreground">could not be read</span>
          ) : restored ? (
            hoursAgo(restored.startedAt)
          ) : (
            <span className="text-destructive">none</span>
          ),
        },
      ]}
    />
  );
}

export function OperationsPage() {
  const jobs = useJobStatus();
  const ceilingsFirst = nearCeilings(useCostReport().data?.ceilings ?? []).length > 0;
  return (
    <div className="space-y-6 [--panel-scroll-offset:calc(var(--app-header-height)+56px)]">
      <PageTitle
        subtitle={
          <>
            Whether the engine is running: which loops are on, when each job last ran, what the AI
            work costs, which sources fail, and whether the backups restore. Only incident reading
            and what each entry is are switched on and off here.
            <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <Link to="/ledger" className="hover:text-foreground">
                Ledger: what it decided →
              </Link>
              <Link to="/autonomy" className="hover:text-foreground">
                Autonomy: how it is checked →
              </Link>
              <Link to="/ai-performance" className="hover:text-foreground">
                AI performance: providers and models →
              </Link>
            </span>
          </>
        }
        aside={<Figures jobs={jobs} />}
      >
        Operations
      </PageTitle>
      <SectionNav
        sections={ceilingsFirst ? CEILINGS_FIRST : SECTIONS}
        label="Sections of the Operations page"
      />
      {ceilingsFirst && <CeilingsPanel id="ceilings" />}

      <JobStatusView id="jobs" status={jobs} />
      <IncidentReaderPanel id="incident-reading" />
      <JunkFilterPanel id="junk-filter" />
      <KindCheckPanel id="kind-check" />
      <EntryKindPanel id="entry-kind" />
      <SwitchesPanel id="switches" />
      {!ceilingsFirst && <CeilingsPanel id="ceilings" />}
      <ReplyItemsPanel id="reading" />
      <CostPanel id="cost" />
      <MediaPanel id="images" />
      <ContextChart id={51} label="Image budgets" />
      <SourceHealthPanel id="source-health" />
      <BackupPanel id="backups" />
    </div>
  );
}
