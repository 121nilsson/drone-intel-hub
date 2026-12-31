import { Scale } from "lucide-react";
import {
  isKnown,
  type Party,
  type Split,
  type SplitRow,
  type WhoSays,
} from "@/entities/radar/maker";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { grouped as withSeparators } from "@/shared/ui/format";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel, Tag } from "@/shared/ui/primitives";
import { count } from "@/shared/ui/radar-words";
import { knownText, partyText, shownText, sinceText, standingTag, type PartyNames } from "./copy";
import { Note } from "./list-parts";
import { grouped } from "./list-rows";

function Value({ party, note }: { party: Party; note?: string | undefined }) {
  const tag = standingTag(party.standing);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Num>{withSeparators(party.value)}</Num>
        {tag && <Tag tone="warning">{tag}</Tag>}
      </span>
      <span className="text-xs text-muted-foreground">{partyText(party)}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </span>
  );
}

const columns = (heads: PartyNames, names: PartyNames): Column<SplitRow>[] => [
  { id: "name", header: "System", cell: (r) => <SystemChip id={r.id} name={r.name} /> },
  { id: "label", header: "Figure", cell: (r) => r.label },
  {
    id: "one",
    header: heads.one,
    cell: (r) => (
      <Value party={r.one} note={r.entryMaker && `The entry names ${r.entryMaker} as its maker.`} />
    ),
  },
  { id: "other", header: heads.other, cell: (r) => <Value party={r.other} /> },
  {
    id: "shown",
    header: "The catalogue shows",
    cell: (r) => (
      <span className="flex flex-col gap-0.5">
        <Num>{withSeparators(r.shown.value)}</Num>
        <span className="text-xs text-muted-foreground">{shownText(r, names)}</span>
      </span>
    ),
  },
  { id: "since", header: "Both read since", cell: sinceText },
];

const HOW_FAR = ["far", "near"] as const;
const HOW_FAR_LABEL = {
  far: "Further apart than two sources may be without disagreeing",
  near: "Closer than that, but more than 5 % apart",
};

function SplitTable({
  list,
  label,
  heads,
  names,
}: {
  list: Split;
  label: string;
  heads: PartyNames;
  names: PartyNames;
}) {
  return (
    <>
      <Note>
        {count(list.figures, "headline figure has a value", "headline figures have a value")} from
        both, and {count(list.over, "is", "are")} more than 5 % apart.
        {list.over > list.rows.length && ` Shown are ${list.rows.length}.`}
      </Note>
      {list.rows.length > 0 && (
        <DataTable
          label={label}
          columns={columns(heads, names)}
          rows={list.rows}
          sections={grouped(
            list.rows,
            HOW_FAR,
            (r) => (r.far ? "far" : "near"),
            (id) => HOW_FAR_LABEL[id],
          )}
          rowKey={(r) => r.key}
          cardLayout="grid"
          tableFrom="3xl"
          bare
        />
      )}
    </>
  );
}

const Heading = ({ children }: { children: string }) => (
  <h3 className="border-t border-border pt-4 text-sm font-semibold text-foreground">{children}</h3>
);

export function WhoSaysPanel({ list }: { list: WhoSays }) {
  return (
    <Panel id="maker" title="Maker against the rest" icon={Scale}>
      <div className="space-y-4">
        <Note>
          Headline figures, such as range or payload, where the maker&apos;s own site or channel
          gives one value and other sources another, whenever they were reported: this is no list of
          the week. A maker&apos;s figure may be a brochure value or one for another variant. The
          others may all repeat one press release: outlets with the same text or picture count as
          one, but the same news in other words does not. Either value may be our misreading.
        </Note>
        <SplitTable
          list={list.maker}
          label="Figures where the maker and others differ"
          heads={{ one: "The maker", other: "Others" }}
          names={{ one: "the maker", other: "the others" }}
        />
        {!isKnown(list.known) && <Note>{knownText(list.known)}</Note>}
        {list.sides && (
          <>
            <Heading>Russian against Ukrainian sources</Heading>
            <SplitTable
              list={list.sides}
              label="Figures where Russian and Ukrainian sources differ"
              heads={{ one: "Russian sources", other: "Ukrainian sources" }}
              names={{ one: "Russian sources", other: "Ukrainian sources" }}
            />
          </>
        )}
        {list.official && (
          <>
            <Heading>Official against independent sources</Heading>
            <SplitTable
              list={list.official}
              label="Figures where official and independent sources differ"
              heads={{ one: "Official sources", other: "Independent sources" }}
              names={{ one: "official sources", other: "independent sources" }}
            />
          </>
        )}
      </div>
    </Panel>
  );
}
