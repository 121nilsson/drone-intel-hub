import { useState } from "react";
import { Radio } from "lucide-react";
import {
  COMPARED_WEEKS,
  droppedShare,
  type SourceChange,
  type SourceWeek,
  type Strip,
  type StripWeek,
} from "@/entities/radar/strip";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Explain } from "@/shared/ui/explain";
import { pct } from "@/shared/ui/format";
import { Num, Panel, Tag } from "@/shared/ui/primitives";
import { Figures, Stat } from "@/shared/ui/stat";
import { CHANGE_LABEL, count, dayText, daysText, num } from "./copy";

/** "24%", or a dash for a day nothing was judged on. */
const dropped = (c: Parameters<typeof droppedShare>[0]) => {
  const share = droppedShare(c);
  return share === undefined ? "—" : pct(share);
};

const rangeText = (values: readonly number[], text: (n: number) => string = num): string => {
  if (!values.length) return "no week before";
  const [min, max] = [Math.min(...values), Math.max(...values)];
  return min === max ? text(min) : `${text(min)} to ${text(max)}`;
};

/** A period of the table: a day that is in no week yet, or a week. */
interface Period {
  id: string;
  label: string;
  /** Said beside the label. */
  note?: string;
  counts: Pick<StripWeek, "collected" | "analysed" | "dropped" | "copies" | "sources">;
  week?: StripWeek;
}

const right = (id: string, header: string, value: (p: Period) => string): Column<Period> => ({
  id,
  header,
  align: "right",
  cell: (p) => <Num>{value(p)}</Num>,
});

const PERIODS: Column<Period>[] = [
  {
    id: "period",
    header: "Collected",
    cell: (p) => (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="whitespace-nowrap">{p.label}</span>
        {p.note && <Tag tone="muted">{p.note}</Tag>}
      </span>
    ),
  },
  right("posts", "Posts", (p) => num(p.counts.collected)),
  right("analysed", "Analysed", (p) => num(p.counts.analysed)),
  right("dropped", "Dropped", (p) => dropped(p.counts)),
  right("copies", "Copies", (p) => num(p.counts.copies)),
  right("sources", "Sources", (p) => num(p.counts.sources)),
  right("own", "Own search", (p) => (p.week ? num(p.week.ownSearch) : "")),
  right("undated", "Undated", (p) => (p.week ? num(p.week.undated) : "")),
  right("entries", "New entries", (p) => (p.week ? num(p.week.newEntries) : "")),
];

const weekNote = (w: StripWeek, i: number): { note?: string } => {
  if (w.emptyDays) return { note: `${count(w.emptyDays, "day")} without posts` };
  return i === 0 ? { note: "this week" } : {};
};

const WEEKS_SHOWN = COMPARED_WEEKS + 1;

export function StripPanel({ strip }: { strip: Strip }) {
  const [week, ...earlier] = strip.weeks;
  if (!week) return null;
  const before = earlier.slice(0, COMPARED_WEEKS);
  const since = strip.days.filter((d) => d.day > week.to).reverse();
  const weeks = strip.weeks.map((w, i): Period => ({
    id: w.from,
    label: daysText(w.from, w.to),
    ...weekNote(w, i),
    counts: w,
    week: w,
  }));
  const periods: Period[] = [
    ...since.map((d) => ({
      id: d.day,
      label: dayText(d.day),
      note: "in no week yet",
      counts: d,
    })),
    ...weeks.slice(0, WEEKS_SHOWN),
  ];
  const { recordedWeeks, waiting } = strip;
  const compare = `in the ${count(before.length, "week")} before`;
  return (
    <Panel id="read" title="What was read" icon={Radio}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          A rise in the lists below may only mean that more was read. Hold them against this first.
        </p>
        <Figures cols={4}>
          <Stat
            flat
            label="Posts this week"
            value={num(week.collected)}
            hint={`${rangeText(before.map((w) => w.collected))} ${compare}`}
          />
          <Stat
            flat
            label="Sources that gave posts"
            value={num(week.sources)}
            hint={`${rangeText(before.map((w) => w.sources))} ${compare}`}
          />
          <Stat
            flat
            label="Dropped by the relevance gate"
            value={dropped(week)}
            hint={`${rangeText(
              before.flatMap((w) => droppedShare(w) ?? []),
              pct,
            )} ${compare}`}
          />
          <Stat
            flat
            label="Waiting to be read"
            value={num(waiting.pending + waiting.failed)}
            hint={`${num(waiting.failed)} of them failed; in no count until they are read`}
          />
        </Figures>
        <SourceChanges sources={strip.sources} />
        <DataTable
          label="What was read, by week"
          columns={PERIODS}
          rows={periods}
          rowKey={(p) => p.id}
          bare
        />
        <GateChanges strip={strip} />
        <div className="space-y-2">
          <Details strip={strip} weeks={weeks} />
          <Explain summary="How the weeks are counted">
            <p>
              A week is seven whole days (UTC) and ends two days before the night it was counted, so
              that its last posts have been read. A post belongs to the day it was collected.
            </p>
            <p>
              The lists count only posts collected within 48 hours of publication and filed on the
              system. Beside each row stand the ones left out: posts from our own search, posts
              without a date or collected late, and posts whose reading was only matched to the
              system while the Queue decides.
            </p>
            <p>
              Posts read before {dayText(recordedWeeks.since)} were recorded in one go from the
              archive as it stood that night, after re-reads and through a gate nobody noted. Their
              weeks are shown as plain counts and never count towards the {recordedWeeks.need} weeks
              a verdict needs. So far there are {recordedWeeks.have} recorded weeks under{" "}
              {recordedWeeks.gate}.
            </p>
          </Explain>
        </div>
      </div>
    </Panel>
  );
}

const CHANGES: readonly { change: SourceChange; text: string }[] = [
  { change: "new", text: "no post in any week before that was read" },
  { change: "back", text: "none in the four weeks before, some earlier" },
  { change: "after", text: "none this week, posts since: the next weeks will rise for it" },
  { change: "silent", text: "gave posts in most of the four weeks before, none since" },
];
const NAMED = 12;

function SourceChanges({ sources }: { sources: readonly SourceWeek[] }) {
  const groups = CHANGES.map((c) => ({
    ...c,
    of: sources.filter((s) => s.change === c.change),
  })).filter((g) => g.of.length);
  if (!groups.length)
    return <p className="text-sm text-muted-foreground">No source started or fell silent.</p>;
  return (
    <dl className="space-y-2 text-sm">
      {groups.map(({ change, text, of }) => (
        <div key={change}>
          <dt className="font-medium text-foreground">
            {CHANGE_LABEL[change]}: {count(of.length, "source")}{" "}
            <span className="font-normal text-muted-foreground">({text})</span>
          </dt>
          <dd className="text-muted-foreground">
            {of
              .slice(0, NAMED)
              .map((s) => sourceText(s, change))
              .join(", ")}
            {of.length > NAMED && ` and ${of.length - NAMED} more, listed under Posts per source`}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function sourceText(s: SourceWeek, change: SourceChange): string {
  if (change === "silent") return `${s.name} (${s.before.join(", ")})`;
  return `${s.name} (${num(change === "after" ? s.since : s.week)})`;
}

function GateChanges({ strip }: { strip: Strip }) {
  const oldest = strip.weeks.at(-1)?.from ?? "";
  const changes = strip.gateChanges.filter((c) => c.day >= oldest);
  const versions = [
    ...new Set(strip.weeks.flatMap((w) => w.gates.flatMap((g) => g.version ?? []))),
  ];
  return (
    <div className="space-y-1 text-sm">
      <h3 className="font-medium text-foreground">Changes to the relevance gate</h3>
      <ul className="space-y-0.5 text-muted-foreground">
        {changes.map((c) => (
          <li key={c.day}>
            {dayText(c.day)}: {c.what}
          </li>
        ))}
        <li>
          Since {dayText(strip.recordedWeeks.since)} each post carries the version that judged it,
          now {strip.recordedWeeks.gate}.{" "}
          {versions.length
            ? `The weeks above were judged under ${versions.join(", ")}.`
            : "No week above has such posts yet."}
        </li>
      </ul>
    </div>
  );
}

const SOURCES: Column<SourceWeek>[] = [
  {
    id: "source",
    header: "Source",
    cell: (s) => (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{s.name}</span>
        {s.change && <Tag tone="muted">{CHANGE_LABEL[s.change]}</Tag>}
      </span>
    ),
  },
  { id: "week", header: "This week", align: "right", cell: (s) => <Num>{num(s.week)}</Num> },
  {
    id: "before",
    header: "Weeks before, nearest first",
    align: "right",
    cell: (s) => <Num>{s.before.map(num).join(", ")}</Num>,
  },
  { id: "since", header: "Since", align: "right", cell: (s) => <Num>{num(s.since)}</Num> },
];

const READERS: Column<Period>[] = [
  PERIODS[0]!,
  {
    id: "readers",
    header: "Read by",
    inCard: "line",
    cell: (p) =>
      p.week?.readers.map((r) => `${r.version ?? "unknown"} (${num(r.posts)})`).join(", ") || "—",
  },
  right("degraded", "Fallback readings", (p) => (p.week ? num(p.week.degraded) : "")),
  right("backfilled", "From the archive", (p) => (p.week ? num(p.week.backfilled) : "")),
];

type Open = "days" | "weeks" | "sources" | "readers";

function Details({ strip, weeks }: { strip: Strip; weeks: readonly Period[] }) {
  const [open, setOpen] = useState<Open>();
  const row = (id: Open, title: string, n: number) => ({
    as: "div" as const,
    size: "sm" as const,
    title,
    count: n,
    open: open === id,
    onToggle: () => setOpen(open === id ? undefined : id),
  });
  const days = [...strip.days]
    .reverse()
    .map((d): Period => ({ id: d.day, label: dayText(d.day), counts: d }));
  return (
    <>
      <DisclosureRow {...row("sources", "Posts per source", strip.sources.length)}>
        <DataTable
          label="Posts per source"
          columns={SOURCES}
          rows={strip.sources}
          rowKey={(s) => s.id}
          bare
        />
      </DisclosureRow>
      <DisclosureRow {...row("days", "Day by day", days.length)}>
        <DataTable
          label="What was read, by day"
          columns={PERIODS.slice(0, 6)}
          rows={days}
          rowKey={(p) => p.id}
          bare
        />
      </DisclosureRow>
      <DisclosureRow {...row("weeks", "Every week read", weeks.length)}>
        <DataTable
          label="What was read, every week"
          columns={PERIODS}
          rows={weeks}
          rowKey={(p) => p.id}
          bare
        />
      </DisclosureRow>
      <DisclosureRow {...row("readers", "Pipeline versions", weeks.length)}>
        <DataTable
          label="Pipeline versions by week"
          columns={READERS}
          rows={weeks}
          rowKey={(p) => p.id}
          bare
        />
      </DisclosureRow>
    </>
  );
}
