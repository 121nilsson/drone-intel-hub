import { TrendingUp } from "lucide-react";
import { MIN_SOURCES } from "@/entities/radar/most-reported";
import type { RadarResult } from "@/entities/radar/result";
import { VERDICT_WEEKS } from "@/entities/radar/strip";
import {
  TIMES_USUAL,
  type MoreThanUsual,
  type SilentRow,
  type UsualRow,
} from "@/entities/radar/usual";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel } from "@/shared/ui/primitives";
import { count, num, rangeText } from "@/shared/ui/radar-words";
import { silentText, usualText } from "./copy";
import { Note } from "./list-parts";
import { number, useOpenRow } from "./list-rows";
import { MayExplain, RowDetails, RowName, type OpenRow } from "./row-details";

const moreColumns = (open: OpenRow): Column<UsualRow>[] => [
  { id: "name", header: "System", cell: (r) => <RowName row={r} open={open} /> },
  number("steady", "From outlets counted before", (r) => r.steady),
  number("week", "All outlets", (r) => r.level.sources),
  {
    id: "usual",
    header: "Weeks compared",
    align: "right",
    cell: (r) => <Num>{usualText(r.usual)}</Num>,
  },
  {
    id: "why",
    header: "May be explained by",
    inCard: "line",
    cell: (r) => <MayExplain checks={r.checks} />,
  },
];

const SILENT: Column<SilentRow>[] = [
  { id: "name", header: "System", cell: (r) => <SystemChip id={r.id} name={r.name} /> },
  {
    id: "usual",
    header: "Weeks compared",
    align: "right",
    cell: (r) => <Num>{usualText(r.usual)}</Num>,
  },
  { id: "read", header: "Were its outlets read?", inCard: "line", cell: silentText },
];

/** What a rule gave in the earlier weeks it could judge; nothing while it could judge none. */
const before = (list: MoreThanUsual, of: (w: MoreThanUsual["earlier"][number]) => number) =>
  list.earlier.length
    ? `; ${rangeText(list.earlier.map(of))} a week in the ${count(list.earlier.length, "earlier week")} with ${VERDICT_WEEKS} to compare with`
    : "";

export function UsualPanel({ list, result }: { list: MoreThanUsual; result: RadarResult }) {
  const open = useOpenRow("usual");
  return (
    <Panel id="usual" title="Reported more than usual" icon={TrendingUp}>
      <div className="space-y-4">
        <Note>
          Systems named by at least {MIN_SOURCES} separate outlets this week, by more than in any of
          the weeks compared and by at least {TIMES_USUAL} times their median, with the outlets new
          to the counts left out. Compared are the {num(list.weeks)} earlier weeks that were
          recorded as they were read under today&apos;s filter. {count(list.over, "system")} this
          week
          {before(list, (w) => w.more)}.
          {list.over > list.rows.length &&
            ` Shown are the ${list.rows.length} furthest above their highest week.`}
          {list.tooNew > 0 &&
            ` ${count(list.tooNew, "more system")} had that many outlets and an entry too young for ${VERDICT_WEEKS} weeks to compare with.`}
        </Note>
        {list.rows.length ? (
          <DataTable
            label="Systems reported more than usual"
            columns={moreColumns(open)}
            rows={list.rows}
            rowKey={(r) => r.id}
            cardLayout="grid"
            tableFrom="3xl"
            bare
            below={(r) =>
              open.id === r.id ? (
                <RowDetails row={r} open={open} checks={r.checks} week={result.week} />
              ) : null
            }
          />
        ) : (
          <Note>No system was reported more than usual this week.</Note>
        )}
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">Fell silent</h3>
          <Note>
            Systems that at least {MIN_SOURCES} separate outlets named in more than half of the
            weeks compared and that no post in the counts named this week.{" "}
            {count(list.silentOver, "system")} this week
            {before(list, (w) => w.silent)}.
            {list.silentOver > list.silent.length &&
              ` Shown are the ${list.silent.length} usually reported most.`}
          </Note>
          {list.silent.length ? (
            <DataTable
              label="Systems that fell silent"
              columns={SILENT}
              rows={list.silent}
              rowKey={(r) => r.id}
              cardLayout="grid"
              bare
            />
          ) : (
            <Note>No such system fell silent this week.</Note>
          )}
        </div>
      </div>
    </Panel>
  );
}
