import { GitCompareArrows } from "lucide-react";
import { FIGURE_WEEKS, type FigureRow, type Figures } from "@/entities/radar/figures";
import type { RadarResult } from "@/entities/radar/result";
import type { RadarSteers } from "@/shared/contracts/radar";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { grouped as withSeparators } from "@/shared/ui/format";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel, Tag } from "@/shared/ui/primitives";
import {
  count,
  dayText,
  isOrdered,
  joined,
  noFigureText,
  notListedText,
} from "@/shared/ui/radar-words";
import {
  FIGURE_STATE,
  figuresLeftOutText,
  figuresReadText,
  proofText,
  earlierText,
  isUnread,
} from "./copy";
import { FigureName, HowMade, Note } from "./list-parts";
import { grouped } from "./list-rows";

/** The two values: an arrow only where the row knows which came first. */
const Change = ({ row: f }: { row: FigureRow }) => (
  <Num>
    {withSeparators(f.before)}{" "}
    {isOrdered(f) ? (
      <>
        <span aria-hidden>→</span>
        <span className="sr-only">then</span>
      </>
    ) : (
      <span className="font-sans text-muted-foreground">against</span>
    )}{" "}
    {withSeparators(f.after)}
  </Num>
);

const COLUMNS: Column<FigureRow>[] = [
  { id: "name", header: "System", cell: (f) => <SystemChip id={f.id} name={f.name} /> },
  { id: "label", header: "Figure", cell: (f) => <FigureName row={f} /> },
  { id: "change", header: "Change", cell: (f) => <Change row={f} /> },
  {
    id: "state",
    header: "What happened",
    cell: (f) => (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {FIGURE_STATE[f.state]}
        {f.held && <Tag tone="warning">One side held</Tag>}
      </span>
    ),
  },
  { id: "by", header: "Later report by", cell: (f) => joined(f.by) },
  {
    id: "day",
    header: "Published",
    cell: (f) =>
      f.dated ? (
        <Num>{dayText(f.day)}</Num>
      ) : (
        <span className="flex flex-col items-start gap-0.5">
          <Tag tone="muted">No date</Tag>
          <span className="text-xs text-muted-foreground">
            read {dayText(f.day)}; may be the older report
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
  const weeks = result.rows.map((r) => r.figures);
  return (
    <Panel
      id="figures"
      title="Confirmed figures that changed or came into dispute"
      icon={GitCompareArrows}
    >
      <div className="space-y-4">
        <Note>
          Each may be an upgrade, a variant&apos;s figure or our misreading; 17 of 200 confirmed
          values read by hand were wrong (8.5%).
        </Note>
        {list.rows.length ? (
          <>
            <DataTable
              label="Confirmed figures that changed or came into dispute"
              columns={COLUMNS}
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
            <Note>{figuresReadText(list.rows, steers)}</Note>
          </>
        ) : (
          <Note>
            {noFigureText(`in the last ${FIGURE_WEEKS} weeks`)} {notListedText(list.leftOut)}
          </Note>
        )}
        <HowMade>
          <p>
            Headline figures, such as range or payload, that were confirmed before a later report
            and after it, and that moved by at least a third of the higher value, or where sources
            began to disagree, or where later sources agree on another value than the ones before. A
            row leaves when that no longer holds, as when the figure has gone back.
          </p>
          <p>
            A row stands on the day the later report was published. {count(weeks[0] ?? 0, "figure")}{" "}
            this week{earlierText(weeks)} The list goes back {FIGURE_WEEKS} weeks and shows the
            newest change of a figure.
            {list.over > list.rows.length &&
              ` Shown are the ${list.rows.length} newest of ${list.over}.`}
          </p>
          <p>{figuresLeftOutText(list.leftOut)}</p>
          <p>
            The second reader takes confirmed values last. While the radar&apos;s steering is on it
            takes them in turn: first the newest one whose figure is not in doubt, then the newest
            one whose figure is, and so on. In doubt is a figure listed here or one whose sources
            disagree. A row whose one side it has held as unconfirmed stays and says so; the
            catalogue may then show the other value.
          </p>
          <p>
            {isUnread(result, "proof")
              ? "What became of the figures shown on earlier nights could not be read that night."
              : proofText(list.proof)}
          </p>
          <p>The 200 values were read on 29 December 2026.</p>
        </HowMade>
      </div>
    </Panel>
  );
}
