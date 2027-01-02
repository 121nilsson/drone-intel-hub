import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useServices } from "@/shared/infra/use-services";
import {
  answerAuditItem,
  disputeAuditControl,
  drawAuditBatch,
  drawAuditFirstSession,
  drawFormalAudit,
  fetchAuditStatus,
  redrawVoidedAudit,
} from "@/shared/infra/verification/verification.functions";
import type { AuditAnswer, AuditStatus } from "@/shared/contracts/verification";
import { BoundMeter } from "@/shared/ui/bound-meter";
import { Btn, CardGrid, EmptyNote, Loading, PageTitle, Panel, Tag } from "@/shared/ui/primitives";
import { pct, pctPrecise } from "@/shared/ui/format";
import { Stat } from "@/shared/ui/stat";
import { DECISION } from "./audit-decision";
import { AuditDisagreements } from "./audit-disagreements";
import { FailedControls } from "./audit-failed-controls";
import { Question } from "./audit-question";
import { FormalEvaluation } from "./audit-formal";
import { Tally } from "./audit-tally";
import { auditRates, meterMax, periodText, rateText } from "./error-rates";

/**
 * The audit of `verified` claims (plan §9, Phase 2): an optional spot check of how often
 * "verified" is right. The system draws; the person answers one question per claim. An answer
 * measures the verifier and never changes the claim, and no loop waits for it (owner's decision,
 * 2026-12-10): nothing here is an approval or a gate.
 */

/** The whole audit in one sentence, with the rate and its bound against the budget. */
function Verdict({ status }: { status: AuditStatus }) {
  const { overall, budget, answeredBetween } = status;
  const all = auditRates(status).find((r) => r.id === "audit");
  if (!all)
    return (
      <p className="text-sm text-muted-foreground">
        No claim has been answered yet. The budget is {pct(budget)}.
      </p>
    );
  return (
    <div className="space-y-2">
      <p className="text-base">
        <span className="font-mono tabular-nums">{pct(overall.errors / overall.answered)}</span> of{" "}
        <span className="font-mono tabular-nums">{overall.answered.toLocaleString("en-US")}</span>{" "}
        checked claims were wrong; the budget is {pct(budget)}.
      </p>
      <BoundMeter
        rate={all.rate}
        bound={all.bound ?? all.rate ?? 0}
        budget={budget}
        max={meterMax([all])}
        over={all.state === "over"}
        short={all.state === "short"}
        label={rateText(all)}
      />
      <p className="text-xs text-muted-foreground">
        {overall.errors} wrong, at most {pctPrecise(overall.upperBound)} at 95% confidence;{" "}
        {overall.cannotTell} more could not be told.
        {answeredBetween && ` Answers given ${periodText(answeredBetween)}.`} The bar runs from the
        rate to that bound on an axis to {pct(meterMax([all]))}; the dashed line is the budget.
      </p>
    </div>
  );
}

export function AuditPage() {
  const svc = useServices();
  const [status, setStatus] = useState<AuditStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The count of claims never drawn scans the catalogue, so it is asked for on opening and after
  // a draw, and carried over between answers.
  const load = useCallback(async (countUndrawn = false) => {
    try {
      const next = await fetchAuditStatus({ data: { countUndrawn } });
      setStatus((prev) => {
        const undrawn = next.undrawn ?? prev?.undrawn;
        return undrawn === undefined ? next : { ...next, undrawn };
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load(true);
  }, [load]);

  const act = async (what: () => Promise<unknown>, done?: string, countUndrawn = false) => {
    setBusy(true);
    try {
      await what();
      if (done) toast.success(done);
      await load(countUndrawn);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const current = status?.next;
  const answer = useCallback(
    (a: AuditAnswer, obviouslyWrong: boolean, readVia: "original" | "translation") => {
      if (!current) return;
      void act(() =>
        answerAuditItem({ data: { id: current.id, answer: a, obviouslyWrong, readVia } }),
      );
    },
    // act and load are stable for the page's life; the answer belongs to the claim on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current?.id],
  );

  // What is already on the page stays there: an answer is saved even when the reading after it fails.
  const failure = error && (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      {status ? "The page could not be brought up to date" : "The audit could not be loaded"} (
      {error}).
      <Btn
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => void act(async () => {}, undefined, true)}
      >
        Try again
      </Btn>
    </div>
  );
  if (!status && failure)
    return (
      <div className="space-y-6">
        <PageTitle>Audit</PageTitle>
        {failure}
      </div>
    );
  if (!status) return <Loading label="Loading the audit…" />;

  const d = DECISION[status.decision];
  return (
    <div className="space-y-6">
      <PageTitle subtitle="How often a verified claim is right, measured by a person reading a random sample. An answer measures the verifier; it never changes a claim.">
        Audit
      </PageTitle>
      {failure}

      {!status.available ? (
        <EmptyNote>The audit needs the server database (DATABASE_URL).</EmptyNote>
      ) : (
        <>
          <Panel
            title="Result"
            right={
              <Tag tone={d.tone} mono>
                {d.label}
              </Tag>
            }
          >
            <Verdict status={status} />
            <p className="mt-3 mb-3 text-sm text-muted-foreground">
              {d.says}{" "}
              <Link to="/autonomy" hash="budgets" className="text-primary hover:underline">
                Every other check →
              </Link>
            </p>
            <CardGrid>
              <Stat
                label="Seed set answered"
                value={`${status.seed.answered} of ${status.seed.size}`}
                hint={
                  status.seed.frozen
                    ? "the first claims drawn; no loop learns from them"
                    : "not drawn yet"
                }
              />
              <Stat
                label="Read through a translation"
                value={`${status.viaTranslation}`}
                hint="counted above, and weaker evidence"
              />
              <Stat
                label="In the post, but plainly wrong"
                value={`${status.obviouslyWrong}`}
                hint="the reading was right and the post is not"
              />
              <Stat
                label="Verified claims never drawn"
                value={
                  status.undrawn === undefined
                    ? "not counted"
                    : status.undrawn.toLocaleString("en-US")
                }
                hint="what more draws can take from"
              />
            </CardGrid>
            <FailedControls
              controls={status.failedControls}
              voided={status.voidedAnswers}
              busy={busy}
              onDispute={(id, disputed) =>
                void act(
                  () => disputeAuditControl({ data: { id, disputed } }),
                  disputed ? "Control disputed; its answers count again" : "Dispute withdrawn",
                )
              }
            />
            <FormalEvaluation
              status={status}
              busy={busy}
              onDraw={() => act(() => drawFormalAudit(), "Formal evaluation drawn", true)}
              onRedraw={() =>
                act(async () => {
                  const r = await redrawVoidedAudit();
                  if (!r) throw new Error("No claim is waiting to be asked again");
                })
              }
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {!status.seed.frozen ? (
                <Btn
                  disabled={busy}
                  onClick={() => act(() => drawAuditFirstSession(), "First session drawn", true)}
                >
                  Draw the first session (about 150 claims)
                </Btn>
              ) : (
                <Btn
                  variant={status.decision === "continue" ? "primary" : "ghost"}
                  disabled={busy || status.undrawn === 0}
                  onClick={() => act(() => drawAuditBatch(), "50 more drawn", true)}
                >
                  Draw 50 more
                </Btn>
              )}
            </div>
          </Panel>

          <Panel title={current ? `Claim · ${status.openCount} waiting` : "Claims"}>
            {current ? (
              <Question key={current.id} item={current} onAnswer={answer} busy={busy} />
            ) : (
              <EmptyNote>
                {status.seed.frozen
                  ? "Nothing waiting. The formal evaluation above is an optional cross-check of the budget."
                  : "Draw the first session to begin."}
              </EmptyNote>
            )}
          </Panel>

          {status.reader && (
            <p className="text-sm text-muted-foreground">
              How the second reader compares with these answers is on the{" "}
              <Link to="/autonomy" hash="second-reader" className="text-primary hover:underline">
                Autonomy page →
              </Link>
            </p>
          )}

          {status.reader && <AuditDisagreements />}

          {status.byFamily.length > 0 && (
            <Panel title="By language and family">
              <CardGrid>
                {status.byLanguage.map((l) => (
                  <Tally key={l.language} label={`language · ${l.language}`} t={l} />
                ))}
                {status.byFamily.map((f) => (
                  <Tally key={f.family} label={`${f.family}${f.alarm ? " · flagged" : ""}`} t={f} />
                ))}
              </CardGrid>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
