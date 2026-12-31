import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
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
import { count, dayText, daysText, joined, num, rangeText } from "@/shared/ui/radar-words";
import { CHANGE_LABEL, filterText, sourceText } from "./copy";

/** "24%", or a dash for a day nothing was judged on. */
const setAside = (c: Parameters<typeof droppedShare>[0]) => {
  const share = droppedShare(c);
  return share === undefined ? "—" : pct(share);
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

const right = (
  id: string,
  header: string,
  value: (p: Period) => string | undefined,
): Column<Period> => ({
  id,
  header,
  align: "right",
  // Null leaves the label out of a card too: a day has no such count.
  cell: (p) => {
    const text = value(p);
    return text === undefined ? null : <Num>{text}</Num>;
  },
});

const PERIOD: Column<Period> = {
  id: "period",
  header: "Collected",
  cell: (p) => (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="whitespace-nowrap">{p.label}</span>
      {p.note && <Tag tone="muted">{p.note}</Tag>}
    </span>
  ),
};
const BY_DAY: Column<Period>[] = [
  PERIOD,
  right("posts", "Posts", (p) => num(p.counts.collected)),
  right("analysed", "Analysed", (p) => num(p.counts.analysed)),
  right("dropped", "Set aside", (p) => setAside(p.counts)),
  right("copies", "Copies", (p) => num(p.counts.copies)),
  right("sources", "Sources", (p) => num(p.counts.sources)),
];
const BY_WEEK: Column<Period>[] = [
  ...BY_DAY,
  right("own", "Own search", (p) => p.week && num(p.week.ownSearch)),
  right("undated", "Undated", (p) => p.week && num(p.week.undated)),
  right("entries", "New entries", (p) => p.week && num(p.week.newEntries)),
];

const weekNote = (w: StripWeek, i: number): { note?: string } => {
  if (w.emptyDays) return { note: `${count(w.emptyDays, "day")} without posts` };
  return i === 0 ? { note: "this week" } : {};
};

/** What is wrong with the weeks compared with, in a hint: "one of those weeks lacks a day". */
function lacking(before: readonly StripWeek[]): string {
  const short = before.filter((w) => w.emptyDays > 0);
  if (!short.length) return "";
  if (short.length > 1) return `; ${short.length} of those weeks lack days`;
  const [{ emptyDays }] = short as [StripWeek];
  return `; one of those weeks lacks ${emptyDays === 1 ? "a day" : `${emptyDays} days`}`;
}

export function StripPanel({ strip }: { strip: Strip }) {
  const [week, ...earlier] = strip.weeks;
  if (!week) return null;
  const before = earlier.slice(0, COMPARED_WEEKS);
  const { waiting } = strip;
  const against = (values: readonly number[], text?: (n: number) => string) =>
    before.length
      ? `${rangeText(values, text)} in the ${count(before.length, "week")} before`
      : "No whole week before";
  return (
    <Panel id="read" title="What was read" icon={Radio}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          A rise in the lists below may only mean that more was read. Check this first.
        </p>
        <Figures cols={4}>
          <Stat
            flat
            label="Posts this week"
            value={num(week.collected)}
            hint={`${against(before.map((w) => w.collected))}${lacking(before)}`}
          />
          <Stat
            flat
            label="Sources that gave posts"
            value={num(week.sources)}
            hint={against(before.map((w) => w.sources))}
          />
          <Stat
            flat
            label="Set aside as not relevant"
            value={setAside(week)}
            hint={against(
              before.flatMap((w) => droppedShare(w) ?? []),
              pct,
            )}
          />
          <Stat
            flat
            label="Waiting to be read"
            value={num(waiting.pending + waiting.failed)}
            hint={
              waiting.failed
                ? `${num(waiting.failed)} of them failed. Not in any count until read`
                : "Not in any count until read"
            }
          />
        </Figures>
        <div className="space-y-1 text-sm text-foreground">
          <p>{changedText(strip.sources)}</p>
          {datesLine(strip.sources) && <p>{datesLine(strip.sources)}</p>}
          {changeLines(strip).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        <Behind strip={strip} />
      </div>
    </Panel>
  );
}

const CHANGES: readonly {
  change: SourceChange;
  text: string;
  said: (n: number, first: boolean) => string;
}[] = [
  {
    change: "new",
    text: "no post in any week before that was read",
    said: (n, first) => `${first ? count(n, "source") : num(n)} read for the first time`,
  },
  {
    change: "back",
    text: "none in the four weeks before, some earlier",
    said: (n, first) => `${first ? count(n, "source") : num(n)} came back`,
  },
  {
    change: "after",
    text: "none in any week read, posts since: the next weeks will rise for it",
    said: (n, first) => `${first ? count(n, "source") : `${num(n)} more`} started after the week`,
  },
  {
    change: "paused",
    text: "some in the weeks before, none this week, posts since",
    said: (n, first) =>
      `${first ? count(n, "source") : num(n)} gave nothing this week but ${n === 1 ? "has" : "have"} since`,
  },
  {
    change: "silent",
    text: "gave posts in most of the four weeks before, none since",
    said: (n, first) => `${first ? count(n, "source") : num(n)} fell silent`,
  },
];

const changed = (sources: readonly SourceWeek[]) =>
  CHANGES.map((c) => ({ ...c, of: sources.filter((s) => s.change === c.change) })).filter(
    (c) => c.of.length,
  );

/** "27 sources read for the first time, 10 more started after the week and 2 fell silent." */
function changedText(sources: readonly SourceWeek[]): string {
  const groups = changed(sources);
  return groups.length
    ? `${joined(groups.map((g, i) => g.said(g.of.length, i === 0)))}.`
    : "No source started or fell silent.";
}

/** An outlet whose posts begin to carry a date begins to count, although we have long read it. */
function datesLine(sources: readonly SourceWeek[]): string {
  const n = sources.filter((s) => s.datesBegan).length;
  return n
    ? `${count(n, "source")} read without dates in the four weeks before ${n === 1 ? "has" : "have"} given dated posts since. Those can count, the earlier ones could not.`
    : "";
}

/** One line per change to our own reading in the week or after it, with what the filter did that day. */
function changeLines(strip: Strip): string[] {
  const [week] = strip.weeks;
  if (!week) return [];
  const shown = strip.weeks.slice(0, COMPARED_WEEKS + 1).flatMap((w) => droppedShare(w) ?? []);
  return strip.changes
    .filter((c) => c.day >= week.from)
    .map((c) => {
      if (c.about === "dates")
        return `On ${dayText(c.day)} ${c.did}. Pages collected from then on can count in the lists; until then none could.`;
      const day = strip.days.find((d) => d.day === c.day);
      const share = day && droppedShare(day);
      const effect =
        share === undefined
          ? ""
          : `: ${pct(share)} of the posts it judged were set aside that day, against ${rangeText(shown, pct)} in the weeks shown`;
      const then =
        c.day > week.to
          ? "Weeks from then on will not compare with these."
          : "This week has days from before and after it, so it does not compare with the weeks before.";
      return `On ${dayText(c.day)} ${c.did}${effect}. ${then}`;
    });
}

function SourceChanges({ sources }: { sources: readonly SourceWeek[] }) {
  const said = (s: SourceWeek, change: SourceChange) =>
    `${sourceText(s.name)} (${change === "silent" ? s.before.map(num).join(", ") : num(s.week || s.since)})`;
  const dated = sources.filter((s) => s.datesBegan);
  return (
    <dl className="space-y-3 text-sm">
      {changed(sources).map(({ change, text, of }) => (
        <div key={change}>
          <dt className="font-medium text-foreground">
            {CHANGE_LABEL[change]}: {count(of.length, "source")}{" "}
            <span className="font-normal text-muted-foreground">({text})</span>
          </dt>
          <dd className="text-muted-foreground">{of.map((s) => said(s, change)).join(", ")}</dd>
        </div>
      ))}
      {dated.length > 0 && (
        <div>
          <dt className="font-medium text-foreground">
            Began to give dated posts: {count(dated.length, "source")}{" "}
            <span className="font-normal text-muted-foreground">
              (posts without a date in the four weeks before, which could not count)
            </span>
          </dt>
          <dd className="text-muted-foreground">
            {dated.map((s) => sourceText(s.name)).join(", ")}
          </dd>
        </div>
      )}
    </dl>
  );
}

function ReadingChanges({ strip }: { strip: Strip }) {
  const { gate, began } = strip.recordedWeeks;
  const versions = [
    ...new Set(strip.weeks.flatMap((w) => w.gates.flatMap((g) => g.version ?? []))),
  ];
  return (
    <ul className="space-y-1 text-sm text-muted-foreground">
      {strip.changes.map((c) => (
        <li key={`${c.day} ${c.did}`}>
          {dayText(c.day, began)}: {c.what}
        </li>
      ))}
      <li>
        Since the recording began on {dayText(began, "")} a post carries the version of the filter
        that judged it, now {filterText(gate)}.{" "}
        {versions.length
          ? `The weeks shown have posts judged under ${joined(versions.map(filterText))}.`
          : "No week shown has such posts yet."}
      </li>
    </ul>
  );
}

const SOURCES: Column<SourceWeek>[] = [
  {
    id: "source",
    header: "Source",
    cell: (s) => (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          to="/dispatches"
          search={{ source: s.id }}
          className="text-primary underline-offset-[3px] hover:underline"
        >
          {sourceText(s.name)}
        </Link>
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
  PERIOD,
  {
    id: "readers",
    header: "Read by",
    inCard: "line",
    cell: (p) =>
      p.week?.readers.map((r) => `${r.version ?? "unknown"} (${num(r.posts)})`).join(", ") || null,
  },
  right("degraded", "Fallback readings", (p) => p.week && num(p.week.degraded)),
  right("backfilled", "From the archive", (p) => p.week && num(p.week.backfilled)),
];

function HowCounted({ strip }: { strip: Strip }) {
  const { began, need, have, gate } = strip.recordedWeeks;
  const day = dayText(began, "");
  return (
    <Explain summary="How the weeks are counted">
      <p>
        A week is seven whole days (UTC) and ends two days before the night it was counted, so that
        its last posts have been read. A post belongs to the day it was collected.
      </p>
      <p>
        The lists count only posts dated within 48 hours of the time we collected them and linked to
        the system. An opened row says what was left out: posts from our own search, posts without a
        date when we read them or with one further away, and posts that may be about the system but
        were not linked to it, because the Queue still holds them or set them aside.
      </p>
      <p>
        A post that was set aside as not relevant when it was recorded, and is found relevant later,
        stays as it was recorded and is in no list.
      </p>
      <p>
        Posts judged before the recording began on {day}, or collected more than 48 hours before it,
        were recorded from the archive as it stood then, after re-reads. Weeks with such posts are
        shown as plain counts and never count towards the {need} weeks a verdict needs. So far there
        are {have} recorded weeks under {filterText(gate)}.
      </p>
      <p>
        The Briefing counts the last seven days and every outlet, also on posts that are left out
        here, so its numbers are often higher.
      </p>
    </Explain>
  );
}

/** Everything behind the four numbers, one step down: it is asked for less often than read past. */
function Behind({ strip }: { strip: Strip }) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      as="div"
      title="Sources, weeks, days and how they are counted"
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <Details strip={strip} />
    </DisclosureRow>
  );
}

type Open = "changes" | "sources" | "weeks" | "days" | "filter" | "readers";

function Details({ strip }: { strip: Strip }) {
  const [open, setOpen] = useState<Open>();
  const row = (id: Open, title: string, content: ReactNode, n?: number) => (
    <DisclosureRow
      as="div"
      size="sm"
      title={title}
      {...(n === undefined ? {} : { count: n })}
      open={open === id}
      onToggle={() => setOpen(open === id ? undefined : id)}
    >
      {content}
    </DisclosureRow>
  );
  const table = <T,>(
    label: string,
    columns: Column<T>[],
    rows: readonly T[],
    key: (r: T) => string,
  ) => <DataTable label={label} columns={columns} rows={rows} rowKey={key} bare />;
  const period = (p: Period) => p.id;
  const days = [...strip.days]
    .reverse()
    .map((d): Period => ({ id: d.day, label: dayText(d.day), counts: d }));
  const weeks = strip.weeks.map((w, i): Period => ({
    id: w.from,
    label: daysText(w.from, w.to),
    ...weekNote(w, i),
    counts: w,
    week: w,
  }));
  const since = days
    .filter((d) => d.id > (strip.weeks[0]?.to ?? ""))
    .map((d) => ({ ...d, note: "in no week yet" }));
  const started = strip.sources.filter((s) => s.change || s.datesBegan).length;
  return (
    <div className="space-y-2">
      {started > 0 &&
        row(
          "changes",
          "Sources that started, fell silent or began to give dates",
          <SourceChanges sources={strip.sources} />,
          started,
        )}
      {row(
        "sources",
        "Posts per source",
        table("Posts per source", SOURCES, strip.sources, (s) => s.id),
        strip.sources.length,
      )}
      {row(
        "weeks",
        "Week by week",
        table("What was read, by week", BY_WEEK, [...since, ...weeks], period),
        weeks.length,
      )}
      {row("days", "Day by day", table("What was read, by day", BY_DAY, days, period), days.length)}
      {row(
        "filter",
        "Changes to what is read and counted",
        <ReadingChanges strip={strip} />,
        strip.changes.length,
      )}
      {row(
        "readers",
        "Pipeline versions",
        table("Pipeline versions by week", READERS, weeks, period),
        weeks.length,
      )}
      <HowCounted strip={strip} />
    </div>
  );
}
