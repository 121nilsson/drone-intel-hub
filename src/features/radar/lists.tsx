import { Link } from "@tanstack/react-router";
import { CircleHelp, ListOrdered, Sparkles } from "lucide-react";
import { useState } from "react";
import type { GapRow, Gaps } from "@/entities/radar/gaps";
import {
  MAX_ABOVE,
  MAX_REPORTED,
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
import type { RadarSteers } from "@/shared/contracts/radar";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SystemChip } from "@/shared/ui/links";
import { Btn, Num, Panel, Sparkline } from "@/shared/ui/primitives";
import { count, num } from "@/shared/ui/radar-words";
import {
  GAP_LABEL,
  NOT_COUNTED,
  STANDING_LABEL,
  USUAL_FIGURE,
  beforeText,
  gapText,
  readDaysText,
  searchSteerText,
  weeklyText,
  earlierText,
  isUnread,
} from "./copy";
import { HowMade, NotAsked, Note, Unread } from "./list-parts";
import { grouped, number, outlets, useOpenRow } from "./list-rows";
import { MayExplain, RowDetails, RowName, type OpenRow } from "./row-details";

// ---------------------------------------------------------------------------------------------
// New in the catalogue

type NewRow = NewEntryRow | NewNameRow;

const newColumns = <T extends NewRow>(open: OpenRow, linked: boolean): Column<T>[] => [
  {
    id: "name",
    header: linked ? "System" : "Name",
    cell: (r) => <RowName row={r} open={open} linked={linked} />,
  },
  outlets("Separate outlets", (r) => r.level.sources),
  { ...number<T>("posts", "Posts", (r) => r.level.posts), inCard: "none" },
  { id: "days", header: "Read", cell: (r) => <Num>{readDaysText(r)}</Num> },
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
          New to this catalogue, not to the world. {count(list.over, "system")} named by at least{" "}
          {MIN_OUTLETS_ENTRY} outlets{earlierText(result.rows.map((r) => r.entries))}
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
        {list.entries.length > 0 && <NotAsked />}
        <HowMade>
          <p>
            Systems whose entry was made this week and that at least {MIN_OUTLETS_ENTRY} outlets
            named. A new name has no usual level, so none is given. Close to is another entry with a
            name like it, which may be the same system.
            {list.over > list.entries.length &&
              ` Shown are the ${list.entries.length} most reported.`}
            {list.outside > 0 &&
              ` ${count(list.outside, "more entry", "more entries")} of the week, such as a fighter or a tank, ${list.outside === 1 ? "is" : "are"} not what the catalogue is about.`}
          </p>
        </HowMade>
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">Names without an entry</h3>
          <Note>
            Names that at least two outlets gave in any of the weeks read. They wait in the{" "}
            <Link to="/intake" className="text-primary hover:underline">
              Queue
            </Link>
            , or were set aside there because no second outlet had them in time.
          </Note>
          {isUnread(result, "names") && <Unread what="The names in the Queue" />}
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
            !isUnread(result, "names") && <Note>No such name has two outlets behind it.</Note>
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
  outlets("This week", (r) => r.level.sources),
  {
    id: "before",
    header: `${count(COMPARED_WEEKS, "week")} before`,
    align: "right",
    cell: (r) => <Num className="whitespace-nowrap">{beforeText(r, weeks)}</Num>,
  },
  number("steady", "Without new outlets", (r) => r.steady),
  { ...number<ReportedRow>("posts", "Posts", (r) => r.level.posts), inCard: "none" },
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

export function MostReportedPanel({ list, result }: { list: MostReported; result: RadarResult }) {
  const open = useOpenRow("reported");
  const weeks = Math.min(COMPARED_WEEKS, result.strip.weeks.length - 1);
  return (
    <Panel id="reported" title="Most reported" icon={ListOrdered}>
      <div className="space-y-4">
        <Note>
          Separate outlets that named each system, against the {count(COMPARED_WEEKS, "week")}{" "}
          before. {count(list.over, "system")} had at least {MIN_SOURCES} this week
          {earlierText(result.rows.map((r) => r.reported))}
        </Note>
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
        {list.rows.length > 0 && <NotAsked />}
        <HowMade>
          <p>
            Outlets that carry the same text or picture, name each other as source, or habitually
            repeat each other count as one. An outlet is new to the counts when, in the four weeks
            before, {NOT_COUNTED}.
          </p>
          <p>
            Systems the catalogue is not about, such as fighters and ballistic missiles, are left
            out.
            {list.over > list.rows.length &&
              ` Shown are the ${MAX_REPORTED} with the most outlets, and those of the ${MAX_ABOVE} furthest above their four weeks that are not among them.`}
          </p>
        </HowMade>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// No confirmed figure

const gapColumns = (steers: RadarSteers): Column<GapRow>[] => [
  { id: "name", header: "System", cell: (g) => <SystemChip id={g.id} name={g.name} /> },
  outlets("Separate outlets", (g) => g.level.sources),
  { ...number<GapRow>("days", "Days", (g) => g.level.days), inCard: "none" },
  {
    id: "state",
    header: "What our search has given",
    inCard: "line",
    cell: (g) => gapText(g, steers),
  },
];

const GAP_STATES = ["one_short", "searched", "not_searched"] as const;
/** Rows shown before the button. */
const FEW = 8;

export function GapsPanel({
  gaps,
  result,
  steers,
}: {
  gaps: Gaps;
  result: RadarResult;
  steers: RadarSteers;
}) {
  const [all, setAll] = useState(false);
  const rows = all ? gaps.rows : gaps.rows.slice(0, FEW);
  return (
    <Panel
      id="missing"
      title="Information gaps: reported, but no confirmed figure"
      icon={CircleHelp}
    >
      <div className="space-y-4">
        <Note>
          Named by at least {MIN_SOURCES} separate outlets this week, with no confirmed figure.
        </Note>
        {rows.length > 0 && (
          <DataTable
            label="Systems without a confirmed figure"
            columns={gapColumns(steers)}
            rows={rows}
            sections={grouped(
              rows,
              GAP_STATES,
              (g) => g.state,
              (id) => GAP_LABEL[id],
            )}
            rowKey={(g) => g.id}
            cardLayout="grid"
            bare
          />
        )}
        {isUnread(result, "searches") ? (
          <Unread what="What the gap search has done, and with it this list," />
        ) : (
          !rows.length && <Note>No system of the week is left to search for.</Note>
        )}
        {gaps.rows.length > FEW && (
          <Btn size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${gaps.rows.length}`}
          </Btn>
        )}
        {rows.length > 0 && (
          <Note>
            The search looks for {USUAL_FIGURE} unless a row says otherwise.{" "}
            {searchSteerText(gaps, steers)}
          </Note>
        )}
        <HowMade>
          <p>
            One report short means that a system has a figure that only another report can confirm.
            Families are left out, and so are systems with a figure that the second reader may still
            confirm.
            {gaps.over > gaps.rows.length &&
              ` Shown are the ${gaps.rows.length} most reported of ${gaps.over}.`}
          </p>
          <p>
            The gap search goes by class first, unmanned and counter-drone systems before others,
            and then by those never searched for or searched for longest ago. Only among systems
            alike in both does it take the one that most separate outlets named this week first. A
            place in the queue is as it stood when this was counted; a system without one rests
            after a search.
          </p>
        </HowMade>
      </div>
    </Panel>
  );
}
