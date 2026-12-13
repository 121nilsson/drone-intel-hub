import { useEffect, useState } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import { useServices } from "@/shared/infra/use-services";
import type { VerifierControlsStatus } from "@/shared/contracts/verification";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { CardGrid, Panel, Tag } from "@/shared/ui/primitives";
import {
  decidedStillNeeded,
  overBudgetReason,
  type ControlStratum,
} from "@/entities/drone/verifier-controls";
import { Stat } from "./stat";
import { Explain } from "./explain";

/**
 * The second reader on claims whose answer is known (plan Section 4.5): a figure altered to be
 * wrong, a claim asked about a system the post does not name, and a right claim as it is. A
 * "supported" on the first two is a false support, a "contradicted" on the last a false objection;
 * each bound is set against the low budget. What a stratum holds (support, objection, neither)
 * follows from them (reader-vote.ts), and the panel says which and why not.
 */

const STATUS: Record<
  ControlStratum["status"],
  { label: string; tone: "success" | "danger" | "muted" }
> = {
  within: { label: "Within budget", tone: "success" },
  over: { label: "Over budget", tone: "danger" },
  too_few: { label: "Too few to say", tone: "muted" },
};

/**
 * One rate as "errors of decided", with what it means. A bound is shown only where it says
 * something: with nothing decided there is no rate, under the minimum a percentage would read as
 * a verdict on a handful of answers, and a clean record whose bound is still over the budget only
 * lacks answers - "0 of 22 · Over budget" read as a reader that errs.
 */
function rate(errors: number, decided: number, bound: number, status: ControlStratum["status"]) {
  if (decided === 0) return <span className="text-muted-foreground">none decided yet</span>;
  if (status === "too_few")
    return (
      <span title={STATUS.too_few.label}>
        {errors} of {decided}
        <span className="text-muted-foreground">
          {" "}
          · {STATUS.too_few.label}, {decidedStillNeeded(decided, errors)} more needed
        </span>
      </span>
    );
  const over = status === "over" ? overBudgetReason(decided, errors) : null;
  if (over?.kind === "short")
    return (
      <span title={`bound ${pctPrecise(bound)}`}>
        {errors} of {decided}
        <span className="text-muted-foreground">
          {" "}
          · within budget so far, {over.more} more needed to show it
        </span>
      </span>
    );
  return (
    <span title={STATUS[status].label}>
      {errors} of {decided} ({pctPrecise(bound)})
      {status !== "within" && (
        <span className="text-muted-foreground"> · {STATUS[status].label}</span>
      )}
    </span>
  );
}

/** What the stratum holds, with the reason for each vote it does not hold. */
function holds(s: ControlStratum) {
  const { votes } = s;
  const held = [votes.support && "support", votes.objection && "objection"].filter(Boolean);
  return (
    <div className="space-y-0.5">
      <Tag tone={held.length ? "success" : "muted"} mono>
        {held.length ? held.join(" + ") : "neither"}
      </Tag>
      <p className="text-[11px] text-muted-foreground">Support: {votes.supportWhy}.</p>
      <p className="text-[11px] text-muted-foreground">Objection: {votes.objectionWhy}.</p>
    </div>
  );
}

const columns: readonly Column<ControlStratum>[] = [
  { id: "family", header: "Family", cell: (s) => s.family },
  { id: "language", header: "Language", cell: (s) => s.language, className: "font-mono" },
  {
    id: "asked",
    header: "Asked",
    cell: (s) => s.asked + s.wrongSystem.asked + s.trueControls.asked,
    align: "right",
    className: "font-mono",
  },
  {
    id: "altered",
    header: "False support, altered figure",
    cell: (s) => rate(s.supported, s.supported + s.unsupported, s.falseSupportBound, s.status),
    className: "font-mono",
  },
  {
    id: "wrongSystem",
    header: "False support, wrong system",
    cell: (s) =>
      rate(
        s.wrongSystem.supported,
        s.wrongSystem.supported + s.wrongSystem.unsupported,
        s.wrongSystem.falseSupportBound,
        s.wrongSystem.status,
      ),
    className: "font-mono",
  },
  {
    id: "trueControls",
    header: "False objection, true claims",
    cell: (s) =>
      rate(
        s.trueControls.falseObjections,
        s.trueControls.supported + s.trueControls.falseObjections,
        s.trueControls.falseObjectionBound,
        s.trueControls.status,
      ),
    className: "font-mono",
  },
  { id: "votes", header: "Votes held", cell: holds },
];

export function VerifierControlsPanel() {
  const { autonomyInsights } = useServices();
  const [status, setStatus] = useState<VerifierControlsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    autonomyInsights.controls().then(
      (s) => {
        if (!cancelled) setStatus(s);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [autonomyInsights]);

  const summary = status?.summary;
  const wrong = status?.wrongSystem;
  const right = status?.trueControls;
  const total = summary ? summary.asked + (wrong?.asked ?? 0) + (right?.asked ?? 0) : 0;

  return (
    <Panel
      title="Second reader on injected errors"
      right={
        <Tag tone="muted" mono>
          grants the votes
        </Tag>
      }
    >
      <p className="text-xs text-muted-foreground">
        Claims with a known answer, asked as a real question is. They measure how often the second
        reader supports something false or objects to something true, and that decides where it
        holds a vote.
      </p>
      <div className="mt-2">
        <Explain>
          <p>
            Three kinds of control. Altered figure: the post does not state the figure. Wrong
            system: the claim is asked about another system the post does not name. A
            &quot;supported&quot; on either is a false support. True claim: shown as it is, so a
            &quot;contradicted&quot; is a false objection (a &quot;not found&quot; is a miss, not an
            objection).
          </p>
          <p>
            In a family and language where altered-figure false supports are within budget, the
            reader&apos;s &quot;supported&quot; confirms an uncertain claim, unless 20 or more
            decided wrong-system controls show it erring more often than the budget allows (a clean
            wrong-system record that is still short takes no vote away); where false objections are
            within budget, its &quot;contradicted&quot;, quoting the post, takes an uncertain claim
            out of the count. The claim stays shown. Elsewhere it is only measured.
          </p>
        </Explain>
      </div>
      {error ? (
        <p className="mt-3 text-sm text-destructive">Could not load the controls ({error}).</p>
      ) : !summary ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : total === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No controls asked yet. The job runs hourly.
        </p>
      ) : (
        <>
          <CardGrid cols={3} className="mt-4">
            <Stat
              label="False supports, altered figure"
              value={`${summary.supported} of ${summary.asked}`}
              hint={`bound ${pctPrecise(summary.falseSupportBound)} against a ${pct(AUDIT_BUDGET)} budget · ${summary.uncertain} uncertain`}
            />
            <Stat
              label="False supports, wrong system"
              value={`${wrong?.supported ?? 0} of ${wrong?.asked ?? 0}`}
              hint={`bound ${pctPrecise(wrong?.falseSupportBound ?? 1)} · ${wrong?.uncertain ?? 0} uncertain`}
            />
            <Stat
              label="False objections, true claims"
              value={`${right?.falseObjections ?? 0} of ${right?.asked ?? 0}`}
              hint={`bound ${pctPrecise(right?.falseObjectionBound ?? 1)} · ${right?.missed ?? 0} missed, not objections`}
            />
          </CardGrid>
          {status.strata.length > 0 && (
            <div className="mt-4">
              <DataTable
                bare
                label="Second reader strata"
                columns={columns}
                rows={status.strata}
                rowKey={(s) => `${s.family}|${s.language}`}
              />
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
