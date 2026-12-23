import { useState } from "react";
import { ListFilter } from "lucide-react";
import { readableFigure } from "@/features/briefing/new-claims";
import { outletsShort } from "@/features/briefing/outlets";
import { SystemLink } from "@/features/briefing/system-link";
import {
  figureCounts,
  type FigureChange,
  type FigureChangeKind,
  type WeekFigures,
} from "@/features/briefing/week-figures";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Btn, EmptyNote, Panel, StandingTag } from "@/shared/ui/primitives";

/** Rows shown before "Show all". */
const FIRST = 12;

/** What happened to the figure, where the two values beside each other do not say it. */
const KIND: Partial<Record<FigureChangeKind, string>> = {
  confirmed: "Now confirmed",
  settled: "No longer disputed",
};

const n = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

function State({ row }: { row: FigureChange }) {
  const word = KIND[row.kind] ?? (row.unconfirmed || row.disputed ? "" : "Confirmed");
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {word && <span className="text-xs text-success">{word}</span>}
      {row.unconfirmed && <StandingTag state="unconfirmed" />}
      {row.disputed && <StandingTag state="disputed" />}
    </span>
  );
}

const columns: Column<FigureChange>[] = [
  {
    id: "system",
    header: "System",
    width: "22%",
    className: "font-medium",
    cell: (r) => <SystemLink drone={r.drone} />,
  },
  {
    id: "attribute",
    header: "Attribute",
    width: "20%",
    className: "text-muted-foreground",
    inCard: "line",
    cell: (r) => (
      <span className="text-muted-foreground">
        {r.spec.label}
        {r.spec.scope ? ` (${r.spec.scope})` : ""}
      </span>
    ),
  },
  {
    id: "was",
    header: "Was",
    width: "15%",
    cell: (r) =>
      r.was ? (
        <span className="text-muted-foreground">
          {readableFigure(r.was.figure, false)}
          {r.was.unconfirmed && !r.unconfirmed ? ", unconfirmed" : ""}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">
          {r.firstOfSystem ? "First figure for the system" : "First figure"}
        </span>
      ),
  },
  {
    id: "now",
    header: "Now",
    width: "15%",
    className: "font-medium",
    cell: (r) => <span className="font-medium">{readableFigure(r.now, false)}</span>,
  },
  { id: "state", header: "State", width: "14%", inCard: "aside", cell: (r) => <State row={r} /> },
  {
    id: "outlets",
    header: "Outlets",
    width: "14%",
    cell: (r) => (
      <span title={r.outlets.join(", ")} className="text-xs text-muted-foreground">
        {outletsShort(r.outlets)}
      </span>
    ),
  },
];

function leftOutText({ repeated, leftOut }: WeekFigures): string {
  const { rejected, implausible, notHardware, noUnit } = leftOut;
  return [
    repeated ? `${n(repeated, "figure")} only repeated` : "",
    notHardware
      ? `${n(notHardware, "order, price or count", "orders, prices and counts")}, which say nothing of what a system can do`
      : "",
    rejected
      ? `${n(rejected, "reported figure")} rejected by the checks${implausible ? `, ${implausible} of them outside what any system can do` : ""}`
      : "",
    noUnit ? `${n(noUnit, "figure")} without a stated unit` : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/** The week's figures against what stood before them (week-figures.ts). */
export function FiguresPanel({ figures }: { figures: WeekFigures }) {
  const [all, setAll] = useState(false);
  const rows = all ? figures.rows : figures.rows.slice(0, FIRST);
  const counts = figureCounts(figures.rows);
  const out = leftOutText(figures);
  return (
    <Panel
      icon={ListFilter}
      id="new-figures"
      title="What changed in what we know"
      right={
        <span className="text-xs text-muted-foreground">
          {counts.confirmed} confirmed · {counts.unconfirmed} unconfirmed
        </span>
      }
    >
      {rows.length ? (
        <DataTable
          bare
          label="Figures the week's reports gave or changed"
          tableFrom="3xl"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.key}
          below={(r) =>
            r.implausible ? (
              <p className="text-xs text-warning">
                Implausible: outside what any system of this kind can do, and no unit slip explains
                it.
              </p>
            ) : null
          }
        />
      ) : (
        <EmptyNote>No report published this week gave a new figure.</EmptyNote>
      )}
      {figures.rows.length > FIRST && (
        <Btn size="sm" variant="ghost" className="mt-3" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${figures.rows.length} figures`}
        </Btn>
      )}
      {out && (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">Not listed: {out}.</p>
      )}
    </Panel>
  );
}
