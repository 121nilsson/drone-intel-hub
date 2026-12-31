import { Link } from "@tanstack/react-router";
import { CircleHelp, ListOrdered, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MAX_GAPS, type GapRow, type Gaps } from "@/entities/radar/gaps";
import {
  MIN_SOURCES,
  standingOf,
  type MostReported,
  type ReportedRow,
  type Standing,
} from "@/entities/radar/most-reported";
import {
  MIN_OUTLETS_ENTRY,
  type NewEntries,
  type NewEntryRow,
  type NewNameRow,
} from "@/entities/radar/new-entries";
import type { RadarResult } from "@/entities/radar/result";
import { COMPARED_WEEKS } from "@/entities/radar/strip";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel, Sparkline } from "@/shared/ui/primitives";
import {
  GAP_LABEL,
  NOT_COUNTED,
  STANDING_LABEL,
  beforeText,
  count,
  gapText,
  num,
  rangeText,
  spanText,
  weeklyText,
} from "./copy";
import { MayExplain, RowDetails, RowName, type OpenRow } from "./row-details";

const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

/** How many rows the rule gave in the weeks before: a workload, not how often it was right. */
function Workload({ rows, one, many }: { rows: readonly number[]; one: string; many: string }) {
  const [now = 0, ...before] = rows;
  return (
    <>
      {count(now, one, many)} this week
      {before.length > 0 &&
        `; ${rangeText(before)} a week in the ${count(before.length, "week")} before`}
      .
    </>
  );
}

function useOpenRow(list: string): OpenRow {
  const [id, setId] = useState<string>();
  return { list, id, toggle: (next) => setId((held) => (held === next ? undefined : next)) };
}

const number = <T,>(id: string, header: string, value: (row: T) => number): Column<T> => ({
  id,
  header,
  align: "right",
  cell: (row) => <Num>{num(value(row))}</Num>,
});

// ---------------------------------------------------------------------------------------------
// New in the catalogue

type NewRow = NewEntryRow | NewNameRow;

const newColumns = <T extends NewRow>(open: OpenRow, linked: boolean): Column<T>[] => [
  {
    id: "name",
    header: linked ? "System" : "Name",
    cell: (r) => <RowName row={r} open={open} linked={linked} />,
  },
  number("sources", "Separate outlets", (r) => r.level.sources),
  number("posts", "Posts", (r) => r.level.posts),
  {
    id: "days",
    header: "Days",
    cell: (r) => (
      <Num>
        {r.level.days}, {spanText(r.firstDay, r.lastDay)}
      </Num>
    ),
  },
  {
    id: "near",
    header: "Close to",
    cell: (r) =>
      r.near ? (
        <SystemChip id={r.near.id} name={r.near.name} />
      ) : (
        <span className="text-muted-foreground">No other name</span>
      ),
  },
];

const nearText = (r: NewRow) =>
  r.near && (
    <p className="text-muted-foreground">
      The name {r.near.how === "spelling" ? "is spelled almost like" : "shares words with"}{" "}
      <SystemChip id={r.near.id} name={r.near.name} />, which may be the same system.
    </p>
  );

export function NewEntriesPanel({ list, result }: { list: NewEntries; result: RadarResult }) {
  const openEntry = useOpenRow("new");
  const openName = useOpenRow("name");
  return (
    <Panel id="new" title="New in the catalogue" icon={Sparkles}>
      <div className="space-y-4">
        <Note>
          Systems whose entry was made this week and that at least {MIN_OUTLETS_ENTRY} outlets
          named. New to this catalogue is not new to the world, so no usual level is given. Close to
          is another entry with a name like it, which may be the same system.{" "}
          <Workload rows={result.rows.map((r) => r.entries)} one="system" many="systems" />
          {list.over > list.entries.length &&
            ` Shown are the ${list.entries.length} most reported.`}
          {list.outside > 0 &&
            ` ${count(list.outside, "more entry", "more entries")} of the week, such as a fighter or a tank, are not what the catalogue is about.`}
        </Note>
        {list.entries.length ? (
          <DataTable
            label="New entries"
            columns={[
              ...newColumns<NewEntryRow>(openEntry, true),
              {
                id: "why",
                header: "May be explained by",
                inCard: "line",
                cell: (r) => <MayExplain checks={r.checks} />,
              },
            ]}
            rows={list.entries}
            rowKey={(r) => r.id}
            cardLayout="grid"
            tableFrom="3xl"
            bare
            below={(r) =>
              openEntry.id === r.id ? (
                <RowDetails row={r} open={openEntry} checks={r.checks} week={result.week}>
                  {nearText(r)}
                </RowDetails>
              ) : null
            }
          />
        ) : (
          <Note>No new entry was named by that many outlets this week.</Note>
        )}
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">Names without an entry</h3>
          <Note>
            Names that at least two outlets gave and no entry has, in all the weeks read and not
            only this one: a name mostly gets an entry as soon as a second outlet has it. They wait
            in the{" "}
            <Link to="/intake" className="text-primary hover:underline">
              Queue
            </Link>
            , or were set aside there because no second outlet had them in time.
          </Note>
          {list.names.length ? (
            <DataTable
              label="Names without an entry"
              columns={newColumns<NewNameRow>(openName, false)}
              rows={list.names}
              rowKey={(r) => r.id}
              cardLayout="grid"
              tableFrom="3xl"
              bare
              below={(r) =>
                openName.id === r.id ? (
                  <RowDetails row={r} open={openName}>
                    {nearText(r)}
                  </RowDetails>
                ) : null
              }
            />
          ) : (
            <Note>No such name has two outlets behind it.</Note>
          )}
        </div>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// Most reported

const reportedColumns = (open: OpenRow, weeks: number): Column<ReportedRow>[] => [
  { id: "name", header: "System", cell: (r) => <RowName row={r} open={open} /> },
  number("week", "This week", (r) => r.level.sources),
  {
    id: "before",
    header: `${count(COMPARED_WEEKS, "week")} before`,
    align: "right",
    cell: (r) => <Num className="whitespace-nowrap">{beforeText(r, weeks)}</Num>,
  },
  number("steady", "From outlets counted before", (r) => r.steady),
  number("posts", "Posts", (r) => r.level.posts),
  { ...number<ReportedRow>("days", "Days", (r) => r.level.days), inCard: "none" },
  {
    id: "weekly",
    header: "By week",
    inCard: "none",
    cell: (r) =>
      r.weekly.length > 0 && (
        // The numbers behind the line are in the opened row.
        <span aria-hidden>
          <Sparkline values={[...r.weekly].reverse().concat(r.level.sources)} />
        </span>
      ),
  },
  {
    id: "why",
    header: "May be explained by",
    inCard: "line",
    cell: (r) => <MayExplain checks={r.checks} />,
  },
];

const STANDINGS: readonly Standing[] = ["above", "above_with_new", "not_above", "too_new"];

/** The rows in labelled groups, without the empty ones. */
const grouped = <T, K extends string>(
  rows: readonly T[],
  order: readonly K[],
  of: (row: T) => K,
  label: (key: K, rows: readonly T[]) => string,
) =>
  order.flatMap((id) => {
    const mine = rows.filter((r) => of(r) === id);
    return mine.length ? [{ id, label: label(id, mine), rows: mine }] : [];
  });

export function MostReportedPanel({ list, result }: { list: MostReported; result: RadarResult }) {
  const open = useOpenRow("reported");
  const weeks = Math.min(COMPARED_WEEKS, result.strip.weeks.length - 1);
  return (
    <Panel id="reported" title="Most reported" icon={ListOrdered}>
      <div className="space-y-4">
        <div className="space-y-2">
          <Note>
            How many separate outlets named each system this week and in the weeks before. Outlets
            that carry the same text or picture, name each other as source, or habitually repeat
            each other count as one. An outlet is new to the counts when, in the four weeks before,{" "}
            {NOT_COUNTED}.
          </Note>
          <Note>
            At least {MIN_SOURCES} separate outlets named{" "}
            <Workload rows={result.rows.map((r) => r.reported)} one="system" many="systems" />
            {list.over > list.rows.length &&
              ` Shown are the ${list.rows.length} with the most outlets.`}{" "}
            Two explanations cannot be checked yet for any row: a merge or split of the entry, and a
            picture handed out by a maker or an official.
          </Note>
        </div>
        {list.rows.length ? (
          <DataTable
            label="Most reported systems"
            columns={reportedColumns(open, weeks)}
            rows={list.rows}
            sections={grouped(list.rows, STANDINGS, standingOf, (id) => STANDING_LABEL[id])}
            rowKey={(r) => r.id}
            cardLayout="grid"
            tableFrom="3xl"
            bare
            below={(r) =>
              open.id === r.id ? (
                <RowDetails row={r} open={open} checks={r.checks} week={result.week}>
                  <p className="text-muted-foreground">{weeklyText(r)}</p>
                </RowDetails>
              ) : null
            }
          />
        ) : (
          <Note>No system was named by that many outlets this week.</Note>
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// No confirmed figure

const GAP_COLUMNS: Column<GapRow>[] = [
  { id: "name", header: "System", cell: (g) => <SystemChip id={g.id} name={g.name} /> },
  number("sources", "Separate outlets", (g) => g.level.sources),
  number("days", "Days", (g) => g.level.days),
  { id: "state", header: "What our search has given", inCard: "line", cell: gapText },
];

const GAP_STATES = ["one_short", "searched", "not_searched"] as const;

export function GapsPanel({ gaps }: { gaps: Gaps }) {
  return (
    <Panel id="missing" title="Reported, but no confirmed figure" icon={CircleHelp}>
      <div className="space-y-4">
        <Note>
          Systems named by at least {MIN_SOURCES} separate outlets this week that have no confirmed
          figure, and what our search for one has given. One report short means that it has a figure
          that only another report can confirm. Families are left out, and so are systems with a
          figure that the second reader may still confirm.
          {gaps.over > MAX_GAPS &&
            ` Shown are the ${gaps.rows.length} most reported of ${gaps.over}.`}
        </Note>
        {gaps.rows.length ? (
          <DataTable
            label="Systems without a confirmed figure"
            columns={GAP_COLUMNS}
            rows={gaps.rows}
            sections={grouped(
              gaps.rows,
              GAP_STATES,
              (g) => g.state,
              (id, rows) => `${GAP_LABEL[id]} (${rows.length})`,
            )}
            rowKey={(g) => g.id}
            cardLayout="grid"
            bare
          />
        ) : (
          <Note>No system of the week is left to search for.</Note>
        )}
      </div>
    </Panel>
  );
}
