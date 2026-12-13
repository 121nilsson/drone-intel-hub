import { useEffect, useState } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import type { ControlStratum } from "@/entities/drone/verifier-controls";
import { decidedStillNeeded } from "@/entities/drone/verifier-controls";
import type { ChallengerStatus } from "@/shared/contracts/challenger-report";
import { fetchChallengerStatus } from "@/shared/infra/verification/challenger.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { CardGrid, Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "./explain";
import { Stat } from "./stat";

/**
 * The challenger (entities/drone/challenger.ts): a model of another family that reads, blind, the
 * claims the second reader contradicted without an objection of its own. Its contradiction counts
 * only where its own true controls keep false objections within budget.
 */

type Row = ControlStratum & { model: string };

function objectionCell(s: Row) {
  const t = s.trueControls;
  const decided = t.supported + t.falseObjections;
  if (decided === 0) return <span className="text-muted-foreground">none decided yet</span>;
  if (t.status === "too_few")
    return (
      <span>
        {t.falseObjections} of {decided}
        <span className="text-muted-foreground">
          {" "}
          · {decidedStillNeeded(decided, t.falseObjections)} more needed
        </span>
      </span>
    );
  return (
    <span>
      {t.falseObjections} of {decided}{" "}
      <span className="text-muted-foreground">(bound {pctPrecise(t.falseObjectionBound)})</span>
    </span>
  );
}

const columns: readonly Column<Row>[] = [
  { id: "model", header: "Model family", cell: (s) => s.model, className: "font-mono text-xs" },
  { id: "family", header: "Attribute family", cell: (s) => s.family },
  { id: "language", header: "Language", cell: (s) => s.language, className: "font-mono" },
  {
    id: "asked",
    header: "True controls",
    cell: (s) => s.trueControls.asked,
    align: "right",
    className: "font-mono",
  },
  { id: "false", header: "False objections", cell: objectionCell, className: "font-mono" },
  {
    id: "holds",
    header: "Its contradiction counts",
    cell: (s) => (
      <div className="space-y-0.5">
        <Tag tone={s.votes.objection ? "success" : "muted"}>{s.votes.objection ? "yes" : "no"}</Tag>
        {!s.votes.objection && (
          <p className="text-[11px] text-muted-foreground">{s.votes.objectionWhy}.</p>
        )}
      </div>
    ),
  },
];

export function ChallengerPanel() {
  const [status, setStatus] = useState<ChallengerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchChallengerStatus().then(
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
  }, []);

  const rows: Row[] =
    status?.families.flatMap((f) => f.strata.map((s) => ({ ...s, model: f.family }))) ?? [];

  return (
    <Panel title="Challenger">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {status && (
        <>
          <p className="text-sm">
            {status.options.length
              ? `May challenge: ${status.options.join(", ")}. For each claim, the first whose model family is neither the second reader's nor an extractor's.`
              : "No model is configured that could challenge."}
          </p>
          <CardGrid cols={2} className="mt-4">
            <Stat
              label="Waiting for a challenge"
              value={String(status.waiting)}
              hint="contradicted by the second reader, with no objection of its own"
            />
            <Stat
              label="Challenged"
              value={String(status.challenged)}
              hint={
                status.challenged
                  ? `${status.contradicted} contradicted too (${pct(status.contradicted / status.challenged)})`
                  : "none yet"
              }
            />
            <Stat
              label="Taken out of the count on the challenger's record"
              value={String(status.backed)}
              hint="shown on the dossier, not counted in consensus"
            />
          </CardGrid>
          {rows.length > 0 && (
            <div className="mt-6">
              <DataTable
                bare
                cards={false}
                label="Challenger true controls per stratum"
                columns={columns}
                rows={rows}
                rowKey={(r) => `${r.model}|${r.family}|${r.language}`}
              />
            </div>
          )}
        </>
      )}
      <div className="mt-4">
        <Explain>
          <p>
            When the second reader contradicts a claim the deterministic checks left uncertain,
            quoting the post, but its own true controls have not earned that contradiction an
            objection in the claim&apos;s stratum, the challenger reads the same question blind: a
            model of another family than the reader and every model that extracted the claim, never
            shown the reader&apos;s answer (job verification:challenge, hourly, at most 15 posts).
          </p>
          <p>
            Only when the challenger contradicts the claim too, quoting the post, and its own true
            controls in that stratum keep false objections within {pct(AUDIT_BUDGET)} (one-sided 95
            % bound, at least 20 decided), is the claim taken out of the count. It stays shown.
            Anything else changes nothing: a claim the two models disagree on stays uncertain. The
            challenger never confirms a claim.
          </p>
          <p>
            Its true controls are verified claims shown as they are, through the same question a
            real one is; a &quot;contradicted&quot; on one is a false objection. Up to 10 an hour,
            for the model family that challenged most. Re-stamped every verification:ai run, so a
            stratum that drifts over budget takes its objections back. Switch AI_CHALLENGER.
          </p>
        </Explain>
      </div>
    </Panel>
  );
}
