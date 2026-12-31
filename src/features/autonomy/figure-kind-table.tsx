import { AUDIT_BUDGET } from "@/entities/drone/audit";
import type { KindStanding } from "@/entities/drone/figure-kind";
import type { FigureKindStatus } from "@/shared/contracts/figure-kind";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct, pctPrecise } from "@/shared/ui/format";
import { useFigureKinds } from "./use-autonomy-status";

/**
 * What the confirmed headline figures are said of (entities/drone/figure-kind.ts): each reader
 * family's record on figures whose kind is known, and how many figures are held on it.
 */

const STANDING: Record<KindStanding["status"], string> = {
  earned: "Yes",
  over: "No, its record does not keep to the budget",
  too_few: "Not yet",
};

const columnsFor = (cases: FigureKindStatus["cases"]): readonly Column<KindStanding>[] => [
  { id: "family", header: "Model family", cell: (s) => s.family, className: "font-mono text-xs" },
  {
    id: "false",
    header: "Took a property for something else",
    cell: (s) => (
      <span>
        <span className="font-mono whitespace-nowrap tabular-nums">
          {s.falseHolds} of {s.properties}
        </span>
        {s.properties > 0 && (
          <div className="text-xs text-muted-foreground">at most {pctPrecise(s.bound)} (95 %)</div>
        )}
      </span>
    ),
  },
  {
    id: "caught",
    header: "Saw the occasion or plan",
    cell: (s) => `${s.caught} of ${s.others}`,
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
            {s.asked} of {cases.properties} known properties asked
          </div>
        )}
      </div>
    ),
  },
];

export function FigureKinds() {
  const { data, error } = useFigureKinds();
  return (
    <section className="mt-6" aria-labelledby="figure-kinds">
      <h3 id="figure-kinds" className="text-sm font-medium">
        What a figure is said of
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        A report can state a figure that is not what the system can do: how far away one target was,
        or a range that is planned. A reader of another model family than the extractor is asked
        about each confirmed headline figure, and one occasion or a plan is shown as unconfirmed. A
        family may do that once it takes at most {pct(AUDIT_BUDGET)} of known properties for
        something else, with 95 % confidence. The known figures were read apart from the catalogue.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Could not load what the figures are said of ({error}).
        </p>
      ) : !data ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <p className="mt-3 text-sm">
            <span className="font-mono tabular-nums">{data.events + data.plans}</span> held now
            <span className="text-muted-foreground">
              {" "}
              · {data.events} one occasion, {data.plans} a plan · {data.read} of {data.asked}{" "}
              figures read
              {data.noReader > 0 && <> · {data.noReader} with no other reader to ask</>} ·{" "}
              {data.waiting} found and not held · {data.ownerReleased} taken back by you
              {data.on ? "" : " · switched off"}
            </span>
          </p>
          {data.readers.length > 0 ? (
            <div className="mt-3">
              <DataTable
                bare
                label="Readers on figures whose kind is known"
                cardLayout="grid"
                tableFrom="3xl"
                columns={columnsFor(data.cases)}
                rows={[...data.readers]}
                rowKey={(s) => s.family}
              />
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              No known figure asked yet. There are {data.cases.properties} properties and{" "}
              {data.cases.others} occasions and plans.
            </p>
          )}
        </>
      )}
    </section>
  );
}
