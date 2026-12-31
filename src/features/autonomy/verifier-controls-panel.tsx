import { useState } from "react";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { pctPrecise } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import {
  decidedStillNeeded,
  overBudgetReason,
  STRATUM_MIN,
  type ControlStratum,
} from "@/entities/drone/verifier-controls";
import { Explain } from "@/shared/ui/explain";
import { FigureKinds } from "./figure-kind-table";
import { ReaderHold } from "./reader-hold-table";
import { RealErrorControls } from "./real-error-controls-table";
import { useControls } from "./use-autonomy-status";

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
  if (decided === 0) return <span className="text-xs text-muted-foreground">none decided yet</span>;
  const count = (
    <span className="font-mono whitespace-nowrap tabular-nums">
      {errors} of {decided}
    </span>
  );
  const note = (text: string) => <div className="text-xs text-muted-foreground">{text}</div>;
  if (status === "too_few")
    return (
      <span title={STATUS.too_few.label}>
        {count}
        {note(`too few, ${decidedStillNeeded(decided, errors)} more needed`)}
      </span>
    );
  const over = status === "over" ? overBudgetReason(decided, errors) : null;
  if (over?.kind === "short")
    return (
      <span title={`bound ${pctPrecise(bound)}`}>
        {count}
        {note(`within so far, ${over.more} more to show it`)}
      </span>
    );
  return (
    <span title={STATUS[status].label}>
      <span className="font-mono whitespace-nowrap tabular-nums">
        {errors} of {decided} ({pctPrecise(bound)})
      </span>
      {status !== "within" && note(STATUS[status].label)}
    </span>
  );
}

/** What the stratum holds, with the reason for each vote it does not hold. */
function holds(s: ControlStratum) {
  const { votes } = s;
  const held = [votes.support && "support", votes.objection && "objection"].filter(Boolean);
  return (
    <div className="min-w-0 space-y-0.5 @5xl/table:min-w-56">
      <span className={held.length ? "font-medium text-primary" : "text-muted-foreground"}>
        {held.length ? held.join(" and ") : "None"}
      </span>
      {!votes.support && (
        <p className="text-xs text-muted-foreground">Support: {votes.supportWhy}.</p>
      )}
      {!votes.objection && (
        <p className="text-xs text-muted-foreground">Objection: {votes.objectionWhy}.</p>
      )}
    </div>
  );
}

/** The same in a card, as one sentence: the reasons are long and the label is not there to help. */
function voteLine(s: ControlStratum) {
  const { votes } = s;
  const held = [votes.support && "support", votes.objection && "objection"].filter(Boolean);
  const why = [
    !votes.support && `Support: ${votes.supportWhy}.`,
    !votes.objection && `Objection: ${votes.objectionWhy}.`,
  ].filter(Boolean);
  return (
    <p className="text-xs text-muted-foreground">
      <span className={held.length ? "font-medium text-primary" : "text-foreground"}>
        {held.length ? `Holds ${held.join(" and ")}.` : "No vote."}
      </span>{" "}
      {why.join(" ")}
    </p>
  );
}

const askedOf = (s: ControlStratum) => s.asked + s.wrongSystem.asked + s.trueControls.asked;

const columns: readonly Column<ControlStratum>[] = [
  {
    id: "family",
    header: "Family",
    cell: (s) => s.family,
    cardCell: (s) => (
      <>
        {s.family} <span className="font-mono text-muted-foreground">{s.language}</span>
      </>
    ),
    className: "whitespace-nowrap",
  },
  {
    id: "language",
    header: "Language",
    inCard: "none",
    cell: (s) => s.language,
    className: "font-mono",
  },
  {
    id: "asked",
    header: "Asked",
    inCard: "aside",
    cell: askedOf,
    cardCell: (s) => (
      <span className="font-mono text-muted-foreground">
        {askedOf(s).toLocaleString("en-US")} asked
      </span>
    ),
    align: "right",
    className: "font-mono",
  },
  {
    id: "altered",
    header: "Supports an altered figure",
    cell: (s) => rate(s.supported, s.supported + s.unsupported, s.falseSupportBound, s.status),
  },
  {
    id: "wrongSystem",
    header: "Supports a wrong system",
    cell: (s) =>
      rate(
        s.wrongSystem.supported,
        s.wrongSystem.supported + s.wrongSystem.unsupported,
        s.wrongSystem.falseSupportBound,
        s.wrongSystem.status,
      ),
  },
  {
    id: "trueControls",
    header: "Objects to a true claim",
    cell: (s) =>
      rate(
        s.trueControls.falseObjections,
        s.trueControls.supported + s.trueControls.falseObjections,
        s.trueControls.falseObjectionBound,
        s.trueControls.status,
      ),
  },
  { id: "votes", header: "Vote", inCard: "line", cell: holds, cardCell: voteLine },
];

/**
 * A stratum is near a vote once it has the decided controls a bound needs, or holds one already.
 * Those are shown; the rest, most of them a handful of controls each, fold into one row.
 */
const near = (s: ControlStratum) =>
  s.votes.support ||
  s.votes.objection ||
  s.supported + s.unsupported >= STRATUM_MIN ||
  s.wrongSystem.supported + s.wrongSystem.unsupported >= STRATUM_MIN ||
  s.trueControls.supported + s.trueControls.falseObjections >= STRATUM_MIN;

/** Holding a vote first, then the fewest controls still needed, then the most asked. */
function order(a: ControlStratum, b: ControlStratum) {
  const held = (s: ControlStratum) => (s.votes.support || s.votes.objection ? 0 : 1);
  const away = (s: ControlStratum) => {
    const r =
      s.status === "over" ? overBudgetReason(s.supported + s.unsupported, s.supported) : null;
    return r?.kind === "short" ? r.more : s.status === "over" ? Infinity : 0;
  };
  return held(a) - held(b) || away(a) - away(b) || b.asked - a.asked;
}

export function VerifierControlsPanel() {
  const { data: status, error } = useControls();
  const [restOpen, setRestOpen] = useState(false);

  const summary = status?.summary;
  const wrong = status?.wrongSystem;
  const right = status?.trueControls;
  const total = summary ? summary.asked + (wrong?.asked ?? 0) + (right?.asked ?? 0) : 0;
  const strata = [...(status?.strata ?? [])].sort(order);
  const shown = strata.filter(near);
  const rest = strata.filter((s) => !near(s));
  const voting = strata.filter((s) => s.votes.support || s.votes.objection).length;

  return (
    <Panel
      title="Second reader on injected errors"
      right={<span className="text-xs text-muted-foreground">Decides where it holds a vote</span>}
    >
      <p className="text-xs text-muted-foreground">
        Claims with a known answer, asked as a real question is. They measure how often the second
        reader supports something false or objects to something true, and that decides where it
        holds a vote. Its error rates over all controls are in Error budgets above.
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
        <p role="alert" className="mt-3 text-sm text-destructive">
          Could not load the controls ({error}).
        </p>
      ) : !summary ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : total === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No controls asked yet. The job runs hourly.
        </p>
      ) : (
        <>
          <p className="mt-4 text-sm">
            Holds a vote in <span className="font-mono tabular-nums">{voting}</span> of{" "}
            <span className="font-mono tabular-nums">{strata.length}</span> families and languages.{" "}
            <span className="text-muted-foreground">
              {total.toLocaleString("en-US")} controls asked in all.
            </span>
          </p>
          {shown.length > 0 && (
            <div className="mt-3">
              <DataTable
                bare
                label="Second reader strata"
                cardLayout="grid"
                tableFrom="5xl"
                columns={columns}
                rows={shown}
                rowKey={(s) => `${s.family}|${s.language}`}
              />
            </div>
          )}
          {rest.length > 0 && (
            <DisclosureRow
              as="div"
              className="mt-3"
              title={
                shown.length
                  ? `${rest.length} more with under ${STRATUM_MIN} decided controls of any kind`
                  : `${rest.length} families and languages, each under ${STRATUM_MIN} decided controls of any kind`
              }
              description="None of them can hold a vote yet; most asked first"
              open={restOpen}
              onToggle={() => setRestOpen((o) => !o)}
            >
              <DataTable
                bare
                label="Second reader strata with too few controls"
                cardLayout="grid"
                tableFrom="5xl"
                columns={columns}
                rows={rest}
                rowKey={(s) => `${s.family}|${s.language}`}
              />
            </DisclosureRow>
          )}
        </>
      )}
      <ReaderHold />
      <FigureKinds />
      {status && <RealErrorControls rows={status.realErrors} />}
    </Panel>
  );
}
