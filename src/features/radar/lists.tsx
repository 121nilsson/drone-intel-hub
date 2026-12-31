import { Link } from "@tanstack/react-router";
import { CircleHelp, ListOrdered, Sparkles } from "lucide-react";
import type { Gaps } from "@/entities/radar/gaps";
import { MAX_GAPS } from "@/entities/radar/gaps";
import { MIN_SOURCES, type MostReported } from "@/entities/radar/most-reported";
import { MIN_OUTLETS_ENTRY, type NewEntries } from "@/entities/radar/new-entries";
import type { NearName } from "@/entities/radar/nearest-name";
import type { RadarResult } from "@/entities/radar/result";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel } from "@/shared/ui/primitives";
import { count, gapText, levelText, nearText, newText, num, reportedText } from "./copy";
import { ReportedItem } from "./reported-item";

/** How many rows the rule gave in the weeks before: a workload, not how often it was right. */
function RowsBefore({ rows }: { rows: readonly number[] }) {
  if (!rows.length) return null;
  return (
    <p className="text-xs text-muted-foreground">
      The same rule gave {rows.map(num).join(", ")} in the {count(rows.length, "week")} before, the
      nearest first.
    </p>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

function Near({ near }: { near: NearName }) {
  return (
    <>
      {` The name ${nearText(near)} `}
      <SystemChip id={near.id} name={near.name} />, which may be the same system.
    </>
  );
}

export function NewEntriesPanel({ list, rows }: { list: NewEntries; rows: RadarResult["rows"] }) {
  return (
    <Panel id="new" title="New entries and new names" icon={Sparkles}>
      <div className="space-y-4">
        <Note>
          Systems whose entry was made this week and that at least {MIN_OUTLETS_ENTRY} outlets
          named. New to this catalogue is not new to the world, so no usual level is given.
          {list.over > list.entries.length &&
            ` Shown are ${list.entries.length} of ${list.over}, the most reported first.`}
          {list.outside > 0 &&
            ` ${count(list.outside, "more entry", "more entries")} of the week, such as a fighter or a tank, are not what the catalogue is about.`}
        </Note>
        <RowsBefore rows={rows.slice(1).map((r) => r.entries)} />
        {list.entries.length ? (
          <ul>
            {list.entries.map((e) => (
              <ReportedItem
                key={e.id}
                name={<SystemChip id={e.id} name={e.name} />}
                row={e}
                checks={e.checks}
              >
                {newText(e)}.{e.near && <Near near={e.near} />}
              </ReportedItem>
            ))}
          </ul>
        ) : (
          <Note>No new entry was named by that many outlets this week.</Note>
        )}
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-foreground">Names without an entry</h3>
          <Note>
            Names in the{" "}
            <Link to="/intake" className="text-primary hover:underline">
              Queue
            </Link>{" "}
            that at least two outlets gave, in all the weeks read and not only this one: a name
            mostly gets an entry as soon as a second outlet has it. The gap search looks for another
            source for those that still wait.
          </Note>
          {list.names.length ? (
            <ul>
              {list.names.map((n) => (
                <ReportedItem
                  key={n.id}
                  name={<span className="text-sm font-medium text-foreground">{n.name}</span>}
                  row={n}
                >
                  {newText(n)}.{n.near && <Near near={n.near} />}
                </ReportedItem>
              ))}
            </ul>
          ) : (
            <Note>No name waits with two outlets behind it.</Note>
          )}
        </div>
      </div>
    </Panel>
  );
}

export function MostReportedPanel({
  list,
  rows,
}: {
  list: MostReported;
  rows: RadarResult["rows"];
}) {
  return (
    <Panel id="reported" title="Most reported" icon={ListOrdered}>
      <div className="space-y-4">
        <Note>
          Counts and their range, not a verdict: whether a week is unusual cannot be said before
          eight weeks are recorded. {count(list.over, "system was", "systems were")} named by at
          least {MIN_SOURCES} sources this week
          {list.over > list.rows.length && `; shown are the ${list.rows.length} with the most`}.
        </Note>
        <RowsBefore rows={rows.slice(1).map((r) => r.reported)} />
        {list.rows.length ? (
          <ol>
            {list.rows.map((r) => (
              <ReportedItem
                key={r.id}
                name={<SystemChip id={r.id} name={r.name} />}
                row={r}
                checks={r.checks}
              >
                {reportedText(r)}.
              </ReportedItem>
            ))}
          </ol>
        ) : (
          <Note>No system was named by that many sources this week.</Note>
        )}
      </div>
    </Panel>
  );
}

const GAP_COLUMNS: Column<Gaps["rows"][number]>[] = [
  { id: "name", header: "System", cell: (g) => <SystemChip id={g.id} name={g.name} /> },
  { id: "level", header: "This week", cell: (g) => <Num>{levelText(g.level)}</Num> },
  { id: "figure", header: "Looks for", cell: (g) => g.figure },
  { id: "state", header: "How it stands", inCard: "line", cell: (g) => gapText(g) },
];

export function GapsPanel({ gaps }: { gaps: Gaps }) {
  return (
    <Panel id="missing" title="Missing and looked for" icon={CircleHelp}>
      <div className="space-y-4">
        <Note>
          Systems that at least {MIN_SOURCES} sources named this week and that no confirmed figure
          says anything about, with what the gap search has done for them.
          {gaps.over > MAX_GAPS &&
            ` Shown are ${gaps.rows.length} of ${gaps.over}, the most reported first.`}
        </Note>
        {gaps.rows.length ? (
          <DataTable
            label="Missing figures"
            columns={GAP_COLUMNS}
            rows={gaps.rows}
            rowKey={(g) => g.id}
            bare
          />
        ) : (
          <Note>Every system named that often has a confirmed figure.</Note>
        )}
      </div>
    </Panel>
  );
}
