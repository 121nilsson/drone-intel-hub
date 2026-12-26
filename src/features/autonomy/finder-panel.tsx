import { useState } from "react";
import {
  INDEPENDENT_FINDERS,
  type Finder,
  type FinderReport,
  type FinderRow,
} from "@/shared/infra/autonomy/finders";
import { fetchFinderReport } from "@/shared/infra/autonomy/finders.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel } from "@/shared/ui/primitives";
import { useShared } from "./use-shared-load";
import { eventLabel } from "./event-labels";
import { Explain } from "@/shared/ui/explain";

/**
 * Who found that a decision the system made on its own was wrong. Only a finder outside the system
 * (a person, a known-answer probe, an outside reference) counts towards the error rate; the
 * system's own takebacks are shown beside it (shared/infra/autonomy/finders.ts).
 */

const count = (n: number) => (n ? String(n) : <span className="text-muted-foreground">0</span>);

const by = (f: Finder, label: string, title: string): Column<FinderRow> & { id: Finder } => ({
  id: f,
  header: <span title={title}>{label}</span>,
  cell: (r) => count(r.takenBack[f]),
  // In a card a finder that took nothing back is left out rather than listed as a zero.
  cardCell: (r) => r.takenBack[f] || null,
  align: "right",
  className: "font-mono",
});

const FINDER_COLUMNS: readonly Column<FinderRow>[] = [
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
];

const BY_COLUMNS: readonly (Column<FinderRow> & { id: Finder })[] = [
  by(
    "self_recheck",
    "Taken back by the loop",
    "the loop's own recheck: its evidence stopped holding",
  ),
  by("invariant", "Invariants", "the nightly check of the catalogue"),
  by("breaker", "Breaker", "taken back when the loop was paused"),
  by("ai_brake", "AI brake", "two readers from different model families"),
  by("other", "Other", "another automated check"),
  by("analyst", "Analyst", "a person"),
  by("probe", "Known answer", "a known-answer probe"),
  by("external", "External", "an outside reference"),
];

const RATE_COLUMN: Column<FinderRow> = {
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
};

const FINDERS_ANY = (r: FinderRow) => Object.values(r.takenBack).some((n) => n > 0);
const load = () => fetchFinderReport();
const sum = (rows: readonly FinderRow[], f: (r: FinderRow) => number) =>
  rows.reduce((a, r) => a + f(r), 0);

/** The finders who took something back, in words: "214 by the loop, 2 by invariants". */
function takenBackSentence(rows: readonly FinderRow[]) {
  const parts = BY_COLUMNS.filter((c) => !INDEPENDENT_FINDERS.has(c.id))
    .map((c) => [c.id, sum(rows, (r) => r.takenBack[c.id])] as const)
    .filter(([, n]) => n > 0)
    .map(([f, n]) => `${n} ${FINDER_WORDS[f]}`);
  return parts.length ? `Taken back without an independent finder: ${parts.join(", ")}.` : "";
}

const FINDER_WORDS: Record<Finder, string> = {
  self_recheck: "by the loop's own recheck",
  invariant: "by the nightly invariants",
  breaker: "by the breaker",
  ai_brake: "by the AI brake",
  other: "by another check",
  analyst: "by an analyst",
  probe: "by a known answer",
  external: "by an outside reference",
};

export function FinderPanel() {
  const { data: report, error } = useShared<FinderReport>("autonomy:finders", load);
  const [restOpen, setRestOpen] = useState(false);
  const rows = report?.rows ?? [];
  // A finder that took nothing back is a column of zeros: it says so once, in the sentence.
  const finders = BY_COLUMNS.filter((c) => rows.some((r) => r.takenBack[c.id] > 0));
  const columns = [...FINDER_COLUMNS, ...finders, RATE_COLUMN];
  const touched = rows.filter((r) => FINDERS_ANY(r));
  const untouched = rows.filter((r) => !FINDERS_ANY(r));
  const made = sum(rows, (r) => r.made);
  const independent = sum(rows, (r) => r.independent);

  return (
    <Panel
      title="Who found the errors"
      right={
        <span className="text-xs text-muted-foreground">
          Only an independent finder counts towards an error rate
        </span>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load who found the errors ({error}).
        </p>
      )}
      {!report && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {report && !rows.length && (
        <p className="text-sm text-muted-foreground">
          No decision the system can take back was made in the last {report.windowDays} days.
        </p>
      )}
      {report && rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="font-mono text-xl tabular-nums">
              {independent}{" "}
              <span className="text-sm text-muted-foreground">
                of {made.toLocaleString("en-US")} decisions
              </span>
            </span>
            <p className="max-w-2xl text-sm text-muted-foreground">
              found wrong by an analyst, a known answer or an outside reference in the last{" "}
              {report.windowDays} days. {takenBackSentence(rows)}
            </p>
          </div>
          {touched.length > 0 && (
            <div className="mt-4">
              <DataTable
                bare
                tableFrom="3xl"
                label="Decisions taken back, by who found the error"
                columns={columns}
                rows={touched}
                rowKey={(r) => r.applied}
              />
            </div>
          )}
          {untouched.length > 0 && (
            <DisclosureRow
              as="div"
              className="mt-3"
              title={`${untouched.length} kind${untouched.length === 1 ? "" : "s"} of decision nobody took back`}
              count={sum(untouched, (r) => r.made).toLocaleString("en-US")}
              open={restOpen}
              onToggle={() => setRestOpen((o) => !o)}
            >
              <DataTable
                bare
                label="Decisions nobody took back"
                columns={[...FINDER_COLUMNS, RATE_COLUMN]}
                rows={untouched}
                rowKey={(r) => r.applied}
              />
            </DisclosureRow>
          )}
        </>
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
