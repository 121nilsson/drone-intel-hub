import { Link } from "@tanstack/react-router";
import { Cpu } from "lucide-react";
import { TERM_DAYS, type NewTerms, type TermRow } from "@/entities/radar/new-terms";
import {
  MAX_BEFORE,
  MIN_MORE,
  MIN_OUTLETS_SPREAD,
  type Spreading,
  type SpreadingRow,
} from "@/entities/radar/spreading";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Num, Panel } from "@/shared/ui/primitives";
import { count } from "@/shared/ui/radar-words";
import { abroadText, carriersText, dayText, daysText, outletsText, spanText } from "./copy";
import { Note } from "./list-parts";
import { number } from "./list-rows";

const spreadingColumns: Column<SpreadingRow>[] = [
  { id: "label", header: "Part", cell: (r) => r.label },
  { id: "before", header: "On before", inCard: "line", cell: (r) => carriersText(r.before) },
  { id: "added", header: "Read on since", inCard: "line", cell: (r) => carriersText(r.added) },
  { id: "abroad", header: "New country", cell: (r) => abroadText(r) || "None" },
  { id: "outlets", header: "Told by", cell: (r) => outletsText(r.level) },
  { id: "days", header: "Read", cell: (r) => <Num>{spanText(r.firstDay, r.lastDay)}</Num> },
];

function SpreadingList({ list }: { list: Spreading }) {
  return (
    <>
      <Note>
        Parts that in what we have read were on at most {MAX_BEFORE} systems before{" "}
        {dayText(list.from, "")} and from {daysText(list.from, list.to)} were read on at least{" "}
        {MIN_MORE} more, or on one from another country, as told by at least {MIN_OUTLETS_SPREAD}{" "}
        separate outlets. A part is known by its name: a family such as Kometa, a maker, a model or
        a designation. We read of it now; it may have been there long before, and systems added may
        be variants of one another.
      </Note>
      <Note>
        {count(list.over, "part")} in these four weeks.
        {list.over > list.rows.length && ` Shown are the ${list.rows.length} on most new systems.`}
        {list.few > 0 &&
          ` Left out ${list.few === 1 ? "is" : "are"} ${count(list.few, "part")} that fewer than ${MIN_OUTLETS_SPREAD} separate outlets tell of.`}
      </Note>
      {list.rows.length > 0 && (
        <DataTable
          label="Parts read on more systems"
          columns={spreadingColumns}
          rows={list.rows}
          rowKey={(r) => r.key}
          cardLayout="grid"
          tableFrom="3xl"
          bare
        />
      )}
    </>
  );
}

const termColumns: Column<TermRow>[] = [
  { id: "term", header: "Term", cell: (t) => t.term },
  { id: "taxonomy", header: "Describes", cell: (t) => t.taxonomy },
  number("systems", "Systems that use it", (t) => t.systems),
  number("outlets", "Separate outlets", (t) => t.outlets),
  { id: "first", header: "First read", cell: (t) => <Num>{dayText(t.firstSeen)}</Num> },
];

function TermsList({ list }: { list: NewTerms }) {
  return (
    <>
      <Note>
        Words for a propulsion or an installation that we first read in the last {TERM_DAYS} days,
        that at least two separate outlets have used and that no term of the{" "}
        <Link to="/taxonomy" className="text-primary hover:underline">
          taxonomy
        </Link>{" "}
        covers. This is no trend: a new wording may name an old technique, or no technique at all.
        Outlets that habitually repeat each other count as one; whether two carried the same text is
        not compared here.
      </Note>
      <Note>
        {count(list.over, "term")} since {dayText(list.since, "")}.
        {list.over > list.rows.length && ` Shown are ${list.rows.length}.`}
        {list.single > 0 &&
          ` Left out ${list.single === 1 ? "is" : "are"} ${count(list.single, "term")} that only one outlet has used.`}
      </Note>
      {list.rows.length > 0 && (
        <DataTable
          label="New technical terms"
          columns={termColumns}
          rows={list.rows}
          rowKey={(t) => t.id}
          cardLayout="grid"
          bare
        />
      )}
    </>
  );
}

/** Parts that spread, once enough of them are dated to say it; until then the new terms. */
export function TechnologyPanel({
  spreading,
  terms,
}: {
  spreading: Spreading | undefined;
  terms: NewTerms | undefined;
}) {
  return (
    <Panel
      id="technology"
      title={spreading ? "Technology spreading" : "New technical terms"}
      icon={Cpu}
    >
      <div className="space-y-4">
        {spreading ? <SpreadingList list={spreading} /> : terms && <TermsList list={terms} />}
      </div>
    </Panel>
  );
}
