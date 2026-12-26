import { useState } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import type { ControlStratum } from "@/entities/drone/verifier-controls";
import { decidedStillNeeded, STRATUM_MIN } from "@/entities/drone/verifier-controls";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel, Tag } from "@/shared/ui/primitives";
import { Explain } from "@/shared/ui/explain";
import { Figures, Stat } from "@/shared/ui/stat";
import { useChallenger } from "./use-autonomy-status";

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
  {
    id: "family",
    header: "Attribute family",
    inCard: "title",
    cell: (s) => s.family,
    cardCell: (s) => (
      <>
        {s.family} <span className="font-mono text-muted-foreground">{s.language}</span>
      </>
    ),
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
    inCard: "line",
    cardCell: (s) => (
      <p className="text-xs text-muted-foreground">
        {s.votes.objection
          ? "Its contradiction counts."
          : `Its contradiction does not count: ${s.votes.objectionWhy}.`}
      </p>
    ),
  },
];

/** "provider:provider/model" as the panel shows it: the provider, then the model's own name. */
function modelChip(option: string) {
  const [provider, ...rest] = option.split(":");
  const model = rest.join(":").split("/").pop() ?? option;
  return (
    <li
      key={option}
      className="rounded-md border border-border px-2.5 py-1 font-mono text-xs"
      title={option}
    >
      <span className="text-muted-foreground">{provider}</span> {model}
    </li>
  );
}

export function ChallengerPanel() {
  const { data: status, error } = useChallenger();
  const [open, setOpen] = useState(false);
  const rows: Row[] =
    status?.families.flatMap((f) => f.strata.map((s) => ({ ...s, model: f.family }))) ?? [];

  const counting = rows.filter((r) => r.votes.objection).length;
  const mostDecided = rows.reduce(
    (m, r) => Math.max(m, r.trueControls.supported + r.trueControls.falseObjections),
    0,
  );

  return (
    <Panel
      title="Challenger"
      right={
        <span className="text-xs text-muted-foreground">
          A third model family, asked when the second reader contradicts
        </span>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load the challenger ({error}).
        </p>
      )}
      {!status && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {status && (
        <>
          <Figures cols={3} className="-mt-(--panel-pad) border-t-0">
            <Stat
              flat
              label="Waiting for a challenge"
              value={String(status.waiting)}
              hint="contradicted by the second reader, with no objection of its own"
            />
            <Stat
              flat
              label="Challenged"
              value={String(status.challenged)}
              hint={
                status.challenged
                  ? `${status.contradicted} contradicted too (${pct(status.contradicted / status.challenged)})`
                  : "none yet"
              }
            />
            <Stat
              flat
              label="Taken out of the count"
              value={String(status.backed)}
              hint="on the challenger's record; still shown on the dossier"
            />
          </Figures>
          <div className="mt-4 space-y-2">
            {status.options.length ? (
              <>
                <p className="text-xs text-muted-foreground">
                  May challenge, for each claim the first whose model family is neither the second
                  reader&apos;s nor an extractor&apos;s
                </p>
                <ul className="flex flex-wrap gap-2">{status.options.map(modelChip)}</ul>
              </>
            ) : (
              <p className="text-sm">No model is configured that could challenge.</p>
            )}
          </div>
          {rows.length > 0 && (
            <DisclosureRow
              as="div"
              className="mt-4"
              title={`${rows.length} model, attribute and language groups`}
              description={
                counting
                  ? `${counting} count${counting === 1 ? "s" : ""}: its contradiction takes a claim out`
                  : mostDecided < STRATUM_MIN
                    ? `None counts yet: the most decided has ${mostDecided} of ${STRATUM_MIN} true controls`
                    : "None counts yet: where enough are decided, false objections are over budget"
              }
              open={open}
              onToggle={() => setOpen((o) => !o)}
            >
              <DataTable
                bare
                cardLayout="grid"
                tableFrom="4xl"
                label="Challenger true controls per stratum"
                columns={columns}
                rows={rows}
                rowKey={(r) => `${r.model}|${r.family}|${r.language}`}
              />
            </DisclosureRow>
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
