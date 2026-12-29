import { AUDIT_BUDGET } from "@/entities/drone/audit";
import type { KnownStanding, KnownStatus } from "@/entities/drone/known-answers";
import { decidedStillNeeded } from "@/entities/drone/verifier-controls";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { useReaderHold } from "./use-autonomy-status";

/**
 * Whether the second reader may hold a value the checks verified (entities/drone/reader-hold.ts):
 * each model family's record on known answers, and how many values are held on it.
 */

const STANDING: Record<KnownStatus, string> = {
  earned: "Yes",
  over: "No, it contradicts too many right answers",
  too_few: "Not yet",
};

const columnsFor = (answers: number): readonly Column<KnownStanding>[] => [
  { id: "family", header: "Model family", cell: (s) => s.family, className: "font-mono text-xs" },
  {
    id: "asked",
    header: "Asked",
    cell: (s) => s.asked,
    align: "right",
    className: "font-mono",
  },
  {
    id: "false",
    header: "Contradicted a right answer",
    cell: (s) => {
      const decided = s.supported + s.falseObjections;
      if (!decided) return <span className="text-muted-foreground">none decided yet</span>;
      return (
        <span>
          <span className="font-mono whitespace-nowrap tabular-nums">
            {s.falseObjections} of {decided}
          </span>
          <div className="text-xs text-muted-foreground">at most {pctPrecise(s.bound)} (95 %)</div>
        </span>
      );
    },
  },
  {
    id: "missed",
    header: "Did not find it",
    cell: (s) => s.missed,
    align: "right",
    className: "font-mono",
  },
  {
    id: "holds",
    header: "May hold a value",
    cell: (s) => (
      <div>
        {STANDING[s.status]}
        {s.status === "too_few" && (
          <div className="text-xs text-muted-foreground">
            {s.asked >= answers
              ? "every known answer is asked, and they do not settle it"
              : `${decidedStillNeeded(s.supported + s.falseObjections, s.falseObjections)} more clean answers needed`}
          </div>
        )}
      </div>
    ),
  },
];

export function ReaderHold() {
  const { data, error } = useReaderHold();
  return (
    <section className="mt-6" aria-labelledby="reader-hold">
      <h3 id="reader-hold" className="text-sm font-medium">
        Holding a verified value
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        When a reader contradicts a value the checks verified, quoting the post, the value is shown
        as unconfirmed. A model family may do that once it contradicts at most {pct(AUDIT_BUDGET)}{" "}
        of answers known to be right, with 95 % confidence. The answers are figures of posts read
        apart from the catalogue and figures Wikidata states.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Could not load the holds ({error}).
        </p>
      ) : !data ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <p className="mt-3 text-sm">
            <span className="font-mono tabular-nums">{data.held}</span> held now
            <span className="text-muted-foreground">
              {" "}
              · {data.waiting} contradicted and not held · {data.ownerReleased} taken back by you ·{" "}
              {data.answers} known answers{data.on ? "" : " · switched off"}
            </span>
          </p>
          {data.readers.length > 0 ? (
            <div className="mt-3">
              <DataTable
                bare
                label="Second reader on known answers"
                cardLayout="grid"
                tableFrom="3xl"
                columns={columnsFor(data.answers)}
                rows={[...data.readers]}
                rowKey={(s) => s.family}
              />
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              No known answer asked yet. Up to ten are asked an hour.
            </p>
          )}
        </>
      )}
    </section>
  );
}
