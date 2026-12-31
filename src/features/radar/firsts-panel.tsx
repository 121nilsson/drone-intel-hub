import { Flag } from "lucide-react";
import { MIN_OUTLETS_FIRST, type FirstRow, type Firsts } from "@/entities/radar/firsts";
import type { RadarResult } from "@/entities/radar/result";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Num, Panel } from "@/shared/ui/primitives";
import { count } from "@/shared/ui/radar-words";
import { FIRST_GROUP, dayText, firstText, spanText } from "./copy";
import { Note, Workload } from "./list-parts";
import { grouped, number, useOpenRow } from "./list-rows";
import { MayExplain, RowDetails, RowName, type OpenRow } from "./row-details";

const columns = (open: OpenRow): Column<FirstRow>[] => [
  { id: "name", header: "System", cell: (r) => <RowName row={r} open={open} /> },
  { id: "first", header: "First we have read of", inCard: "line", cell: firstText },
  number("sources", "Separate outlets", (r) => r.level.sources),
  number("posts", "Posts", (r) => r.level.posts),
  {
    id: "days",
    header: "Read",
    cell: (r) => <Num>{spanText(r.firstDay, r.lastDay)}</Num>,
  },
  {
    id: "why",
    header: "May be explained by",
    inCard: "line",
    cell: (r) => <MayExplain checks={r.checks} />,
  },
];

const GROUPS = ["event", "user"] as const;
const groupOf = (r: FirstRow) =>
  r.firsts.some((f) => f.kind !== "user_abroad") ? "event" : "user";

export function FirstsPanel({ list, result }: { list: Firsts; result: RadarResult }) {
  const open = useOpenRow("firsts");
  return (
    <Panel id="firsts" title="Firsts" icon={Flag}>
      <div className="space-y-4">
        <div className="space-y-2">
          <Note>
            The first strike, delivery or production we have read of for a system that in earlier
            weeks was only unveiled or tested, and the first user we have read of outside a
            system&apos;s own country. A first we have read is not a first in the world: events have
            been read since {dayText(list.since, "")}, and a post may tell of something old.
          </Note>
          <Note>
            One stands in the week in which the post of a second separate outlet was collected.{" "}
            <Workload
              rows={result.rows.map((r) => r.firsts)}
              one="system with a first"
              many="systems with a first"
            />
            {list.over > list.rows.length && ` Shown are the ${list.rows.length} most reported.`}
            {list.single > 0 &&
              ` Left out ${list.single === 1 ? "is" : "are"} ${count(list.single, "system")} with a first told this week that fewer than ${MIN_OUTLETS_FIRST} separate outlets have stated in posts that count.`}{" "}
            {count(list.waiting, "system has", "systems have")} only been unveiled or tested in the
            events read so far.
          </Note>
        </div>
        {list.rows.length ? (
          <DataTable
            label="Firsts of the week"
            columns={columns(open)}
            rows={list.rows}
            sections={grouped(list.rows, GROUPS, groupOf, (id) => FIRST_GROUP[id])}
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
          <Note>No first was stated by a second outlet this week.</Note>
        )}
      </div>
    </Panel>
  );
}
