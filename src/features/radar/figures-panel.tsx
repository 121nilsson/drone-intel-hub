import { GitCompareArrows } from "lucide-react";
import { FIGURE_WEEKS, type FigureRow, type Figures } from "@/entities/radar/figures";
import type { RadarResult } from "@/entities/radar/result";
import type { RadarSteers } from "@/shared/contracts/radar";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel, Tag } from "@/shared/ui/primitives";
import {
  FIGURE_STATE,
  figureReadText,
  figureReportText,
  figuresLeftOutText,
  proofText,
  readerSteerText,
} from "./copy";
import { Note, Workload } from "./list-parts";
import { grouped } from "./list-rows";

const columns = (steered: boolean): Column<FigureRow>[] => [
  { id: "name", header: "System", cell: (f) => <SystemChip id={f.id} name={f.name} /> },
  { id: "label", header: "Figure", cell: (f) => f.label },
  { id: "before", header: "Before", cell: (f) => <Num>{f.before}</Num> },
  { id: "after", header: "Later report", cell: (f) => <Num>{f.after}</Num> },
  {
    id: "state",
    header: "What we have read",
    inCard: "line",
    cell: (f) => (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {f.held && <Tag tone="warning">One side held</Tag>}
        <span>
          {FIGURE_STATE[f.state]} {figureReportText(f)} {figureReadText(f, steered)}
        </span>
      </span>
    ),
  },
];

const WHEN = ["week", "before"] as const;
const WHEN_LABEL = {
  week: "Reported this week",
  before: `Reported in the ${FIGURE_WEEKS - 1} weeks before`,
};

export function FiguresPanel({
  list,
  result,
  steers,
}: {
  list: Figures;
  result: RadarResult;
  steers: RadarSteers;
}) {
  return (
    <Panel id="figures" title="Figures that changed or disagree" icon={GitCompareArrows}>
      <div className="space-y-4">
        <div className="space-y-2">
          <Note>
            Headline figures, such as range or payload, that were confirmed before a later report
            and after it, and where the two are further apart than two sources may be without
            disagreeing, or where sources began to disagree. A row may be an upgrade, a
            variant&apos;s figure or our misreading, and nothing here tells which: of 200 confirmed
            values read by hand on 29 December 2026, 17 were wrong (8.5 %).
          </Note>
          <Note>
            A row stands on the day the later report was published.{" "}
            <Workload rows={result.rows.map((r) => r.figures)} one="change" many="changes" /> The
            list goes back {FIGURE_WEEKS} weeks and shows the newest change of a figure.
            {list.over > list.rows.length &&
              ` Shown are the ${list.rows.length} newest of ${list.over}.`}{" "}
            {figuresLeftOutText(list.leftOut)}
          </Note>
          <Note>{readerSteerText(steers)}</Note>
        </div>
        {list.rows.length ? (
          <DataTable
            label="Figures that changed or disagree"
            columns={columns(steers.on && steers.reader)}
            rows={list.rows}
            sections={grouped(
              list.rows,
              WHEN,
              (f) => (f.week === 0 ? "week" : "before"),
              (id) => WHEN_LABEL[id],
            )}
            rowKey={(f) => f.key}
            cardLayout="grid"
            tableFrom="3xl"
            bare
          />
        ) : (
          <Note>No confirmed figure changed or came into dispute in these weeks.</Note>
        )}
        <Note>{proofText(list.proof)}</Note>
      </div>
    </Panel>
  );
}
