import { useEffect, useState } from "react";
import type { Finder, FinderReport, FinderRow } from "@/shared/infra/autonomy/finders";
import { fetchFinderReport } from "@/shared/infra/autonomy/finders.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import { eventLabel } from "./event-labels";
import { Explain } from "./explain";

/**
 * Who found that a decision the system made on its own was wrong. Only a finder outside the system
 * (a person, a known-answer probe, an outside reference) counts towards the error rate; the
 * system's own takebacks are shown beside it (shared/infra/autonomy/finders.ts).
 */

const count = (n: number) => (n ? String(n) : <span className="text-muted-foreground">0</span>);

const by = (f: Finder, label: string, title: string): Column<FinderRow> => ({
  id: f,
  header: <span title={title}>{label}</span>,
  cell: (r) => count(r.takenBack[f]),
  align: "right",
  className: "font-mono",
});

const columns: readonly Column<FinderRow>[] = [
  {
    id: "kind",
    header: "Decision",
    cell: (r) => (
      <span>
        {eventLabel(r.applied)}
        {r.truncated && (
          <span className="text-muted-foreground" title="the ledger read was cut at its limit">
            {" "}
            (newest only)
          </span>
        )}
      </span>
    ),
  },
  { id: "made", header: "Made", cell: (r) => r.made, align: "right", className: "font-mono" },
  by("self_recheck", "By the loop", "the loop's own recheck: its evidence stopped holding"),
  by("invariant", "Invariants", "the nightly check of the catalogue"),
  by("breaker", "Breaker", "taken back when the loop was paused"),
  by("ai_brake", "AI brake", "two readers from different model families"),
  by("other", "Other", "another automated check"),
  by("analyst", "Analyst", "a person"),
  by("probe", "Known answer", "a known-answer probe"),
  by("external", "External", "an outside reference"),
  {
    id: "rate",
    header: "Found independently",
    cell: (r) =>
      r.independent === 0 ? (
        <span className="text-muted-foreground">none of {r.made}</span>
      ) : (
        <span>
          {r.independent} of {r.made} ({pct(r.independent / r.made)}, bound {pctPrecise(r.bound)})
        </span>
      ),
    className: "font-mono text-xs",
  },
];

export function FinderPanel() {
  const [report, setReport] = useState<FinderReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchFinderReport().then(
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
    <Panel title="Who found the errors">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {report && !report.rows.length && (
        <p className="text-sm text-muted-foreground">
          No decision the system can take back was made in the last {report.windowDays} days.
        </p>
      )}
      {report && report.rows.length > 0 && (
        <DataTable
          bare
          cards={false}
          label="Decisions taken back, by who found the error"
          columns={columns}
          rows={report.rows}
          rowKey={(r) => r.applied}
        />
      )}
      <div className="mt-4">
        <Explain>
          <p>
            Every decision the system makes on its own and can take back, made in the last 30 days,
            and of those, the ones taken back since, by who found the error. Read from the
            withdrawal in the ledger (its actor and reason), so it covers every decision on record.
          </p>
          <p>
            Only a finder outside the system counts as independent: a person, a known-answer probe
            or an outside reference. The loop&apos;s own recheck, the nightly invariants and breaker
            and the AI brake are the system judging itself, so they are shown but not counted: a
            loop that takes back its own mistakes still made them, and a rate built on its own
            findings says how often it noticed, not how often it was wrong. The bound is the
            one-sided 95 % upper bound on the independently found rate.
          </p>
          <p>
            Read it as a floor: an error nobody outside the system looked at is not counted. The
            known-answer probes take back one kind of decision, a model route that made the same
            posts read worse; no outside reference takes anything back yet. What this rate will
            steer comes next: a category whose independently found errors exceed the budget pauses
            its own autonomous steps.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
