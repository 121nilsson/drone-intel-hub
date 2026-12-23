import { f1Bound, wilson, type ScoreCounts } from "@/entities/drone/wilson";
import type { EvalKeyTrend, EvalReportRow } from "@/shared/infra/evaluation/evaluation.server";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct } from "@/shared/ui/format";
import { EmptyNote, Eyebrow, Panel, Sparkline } from "@/shared/ui/primitives";
import { Coverage } from "./evaluation-kpi";
import type { Loaded } from "./use-evaluation-history";

function Share({ label, n, of }: { label: string; n: number; of: number }) {
  const b = wilson(n, of);
  return (
    <div>
      <Eyebrow>{label}</Eyebrow>
      <p className="font-mono text-sm">
        {of ? pct(n / of) : "—"}{" "}
        <span className="text-xs text-muted-foreground">
          {n} of {of}
          {of > 0 && `, ${pct(b.lower)} to ${pct(b.upper)}`}
        </span>
      </p>
    </div>
  );
}

const Bound = ({ counts }: { counts: ScoreCounts | undefined }) => {
  const b = counts && f1Bound(counts);
  return b ? (
    <>
      {b.lower.toFixed(2)} to {b.upper.toFixed(2)}
    </>
  ) : (
    <span className="text-muted-foreground">not stored</span>
  );
};

const KEY_COLUMNS: Column<EvalKeyTrend>[] = [
  { id: "key", header: "Attribute", className: "font-mono text-xs", cell: (k) => k.key },
  {
    id: "f1",
    header: "F1",
    align: "right",
    inCard: "aside",
    className: "font-mono text-xs",
    cell: (k) => k.values.at(-1)?.toFixed(2),
    cardCell: (k) => `F1 ${k.values.at(-1)?.toFixed(2)}`,
  },
  {
    id: "bound",
    header: "Between",
    align: "right",
    className: "font-mono text-xs",
    cell: (k) => <Bound counts={k.latest} />,
  },
  {
    id: "cases",
    header: "Right, wrong, missed",
    align: "right",
    className: "font-mono text-xs",
    cell: (k) =>
      k.latest ? `${k.latest.tp}, ${k.latest.fp}, ${k.latest.fn}` : <Bound counts={undefined} />,
  },
  {
    id: "trend",
    header: "Trend",
    cell: (k) => (
      <span className="flex items-center gap-2">
        <Sparkline values={k.values} width={80} height={16} />
        <span className="text-xs text-muted-foreground">{k.values.length} runs</span>
      </span>
    ),
  },
];

/** How well the rule-based reader reads, from the nightly run, with what each score is counted from. */
export function ScorePanel({
  reports,
  keyTrends,
}: {
  reports: Loaded<EvalReportRow[]>;
  keyTrends: Loaded<EvalKeyTrend[]>;
}) {
  const latest = typeof reports === "string" ? undefined : reports[0];
  const counts = latest?.counts;
  const bound = counts && f1Bound(counts);
  return (
    <Panel
      title="How well the rule-based reader reads"
      right={
        latest && (
          <span className="font-mono text-2xs text-muted-foreground">
            {latest.generatedAt.slice(0, 10)} · {latest.totalItems} reports
          </span>
        )
      }
    >
      {typeof reports === "string" ? (
        <EmptyNote>
          {reports === "loading" ? "Loading…" : "The stored evaluations could not be loaded."}
        </EmptyNote>
      ) : !latest ? (
        <EmptyNote>No evaluation stored yet. One runs every night.</EmptyNote>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              <Eyebrow>F1</Eyebrow>
              <p className="text-2xl font-semibold tabular-nums">{latest.f1.toFixed(2)}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {bound
                  ? `${bound.lower.toFixed(2)} to ${bound.upper.toFixed(2)}, ${bound.cases} figures`
                  : "number of figures not stored"}
              </p>
            </div>
            {counts && (
              <>
                <Share label="Of what it read, right" n={counts.tp} of={counts.tp + counts.fp} />
                <Share label="Of what is there, found" n={counts.tp} of={counts.tp + counts.fn} />
              </>
            )}
            {reports.length > 1 && (
              <div className="flex items-center gap-2">
                <Sparkline values={reports.map((r) => r.f1).reverse()} width={120} height={24} />
                <span className="font-mono text-2xs text-muted-foreground">
                  F1, last {reports.length} runs
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {latest.reference && <Coverage c={latest.reference} />}
            <p className="max-w-prose">
              Measured against the stored reading of the same reports. Bounds hold at 95 % and count
              every figure as its own case, so they are a little too narrow.
            </p>
          </div>
        </div>
      )}
      {typeof keyTrends !== "string" && keyTrends.length > 0 && (
        <div className="mt-5">
          <Eyebrow as="h3">Per attribute</Eyebrow>
          <div className="mt-2">
            <DataTable
              label="Scores per attribute"
              bare
              cardLayout="grid"
              columns={KEY_COLUMNS}
              rows={keyTrends}
              rowKey={(k) => k.key}
            />
          </div>
        </div>
      )}
    </Panel>
  );
}
