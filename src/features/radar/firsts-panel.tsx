import { Flag } from "lucide-react";
import {
  MIN_OUTLETS_FIRST,
  isStatusFirst,
  type FirstRow,
  type Firsts,
} from "@/entities/radar/firsts";
import type { RadarResult } from "@/entities/radar/result";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Num, Panel } from "@/shared/ui/primitives";
import { count, dayText } from "@/shared/ui/radar-words";
import { FIRST_GROUP, firstText, readDaysText, earlierText, isUnread } from "./copy";
import { HowMade, NotAsked, Note, Unread } from "./list-parts";
import { grouped, number, outlets, useOpenRow } from "./list-rows";
import { MayExplain, RowDetails, RowName, type OpenRow } from "./row-details";

const columns = (open: OpenRow): Column<FirstRow>[] => [
  { id: "name", header: "System", cell: (r) => <RowName row={r} open={open} /> },
  { id: "first", header: "First we have read of", inCard: "line", cell: firstText },
  outlets("Separate outlets", (r) => r.level.sources),
  { ...number<FirstRow>("posts", "Posts", (r) => r.level.posts), inCard: "none" },
  { id: "days", header: "Read", cell: (r) => <Num>{readDaysText(r)}</Num> },
  {
    id: "why",
    header: "May be explained by",
    inCard: "line",
    cell: (r) => <MayExplain checks={r.checks} />,
  },
];

const GROUPS = ["event", "user"] as const;
const groupOf = (r: FirstRow) => (isStatusFirst(r) ? "event" : "user");

export function FirstsPanel({ list, result }: { list: Firsts; result: RadarResult }) {
  const open = useOpenRow("firsts");
  // Before that day no event was read, so a week with days before it says nothing.
  const weeks = result.rows.filter((r) => r.from >= list.since);
  const events = weeks.map((r) => r.firsts);
  const users = weeks.map((r) => r.users);
  return (
    <Panel
      id="firsts"
      title="Firsts: what a system did for the first time in our posts"
      icon={Flag}
    >
      <div className="space-y-4">
        <Note>
          The first we have read, not the first in the world: events have been read only since{" "}
          {dayText(list.since, "")}.
        </Note>
        {isUnread(result, "users") && <Unread what="What our readings say of users" />}
        {list.rows.length ? (
          <>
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
            <NotAsked />
          </>
        ) : (
          <Note>No first was stated by a second outlet this week.</Note>
        )}
        <HowMade>
          <p>
            The first strike, delivery or production we have read of for a system that in earlier
            weeks was only unveiled or tested, and the first user we have read of outside a
            system&apos;s own country. A post may tell of something old.
          </p>
          <p>
            One stands in the week in which the post of a second separate outlet was collected.{" "}
            {count(events[0] ?? 0, "system")} with a first strike, delivery or production this week
            {earlierText(events)} {count(users[0] ?? 0, "system")} with a first foreign user and
            none of those this week{earlierText(users)}
            {list.over > list.rows.length && ` Shown are the ${list.rows.length} most reported.`}
          </p>
          <p>
            {list.single > 0 &&
              `Left out ${list.single === 1 ? "is" : "are"} ${count(list.single, "system")} with a first told this week that fewer than ${MIN_OUTLETS_FIRST} separate outlets have stated in posts that count. `}
            {count(list.waiting, "system has", "systems have")} only been unveiled or tested in the
            events read so far.
          </p>
        </HowMade>
      </div>
    </Panel>
  );
}
