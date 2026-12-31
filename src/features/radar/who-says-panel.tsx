import { Scale } from "lucide-react";
import {
  bothConfirmed,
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
import {
  knownText,
  partyText,
  shownText,
  sinceText,
  splitText,
  standingTag,
  whyText,
  type PartyNames,
} from "./copy";
import { FigureName, HowMade, Note } from "./list-parts";
import { grouped } from "./list-rows";

function Value({ party, entryMaker }: { party: Party; entryMaker?: string | undefined }) {
  const tag = standingTag(party.standing);
  const why = whyText(party);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Num className={tag ? "text-muted-foreground" : ""}>{withSeparators(party.value)}</Num>
        {tag && <Tag tone="warning">{tag}</Tag>}
      </span>
      <span className="text-xs text-muted-foreground">{partyText(party, entryMaker)}</span>
      {why && <span className="text-xs text-muted-foreground">{why}</span>}
    </span>
  );
}

const columns = (heads: PartyNames, names: PartyNames): Column<SplitRow>[] => [
  { id: "name", header: "System", cell: (r) => <SystemChip id={r.id} name={r.name} /> },
  {
    id: "label",
    header: "Figure",
    cell: (r) => (
      <FigureName row={r}>
        <span className="text-xs text-muted-foreground">
          {r.far ? "further apart than sources may differ" : "within what sources may differ"}
        </span>
      </FigureName>
    ),
  },
  {
    id: "one",
    header: heads.one,
    cell: (r) => <Value party={r.one} entryMaker={r.entryMaker} />,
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
  { id: "since", header: "Both stated since", cell: sinceText },
];

const CONFIRMED = ["both", "one"] as const;
const CONFIRMED_LABEL = {
  both: "Both sides confirmed",
  one: "One side not confirmed: more likely our misreading than a disagreement",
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
        {splitText(list)}
        {list.over > list.rows.length && ` Shown are ${list.rows.length}.`}
      </Note>
      {list.rows.length > 0 && (
        <DataTable
          label={label}
          columns={columns(heads, names)}
          rows={list.rows}
          sections={grouped(
            list.rows,
            CONFIRMED,
            (r) => (bothConfirmed(r) ? "both" : "one"),
            (id) => CONFIRMED_LABEL[id],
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
    <Panel id="maker" title="Sources that disagree: the maker against the rest" icon={Scale}>
      <div className="space-y-4">
        <Note>
          A standing list, not of the week. Either value may be a brochure figure, another
          variant&apos;s or our misreading.
        </Note>
        <SplitTable
          list={list.maker}
          label="Figures where the maker and others differ"
          heads={{ one: "Maker's side", other: "Others" }}
          names={{ one: "the maker", other: "the others" }}
        />
        <HowMade>
          <p>
            Headline figures, such as range or payload, where the maker&apos;s own site or channel
            gives one value and other sources another, whenever they were reported. Two values up to
            5% apart count as the same. The others may all repeat one press release: outlets with
            the same text or picture count as one, but the same news in other words does not.
          </p>
          {!isKnown(list.known) && <p>{knownText(list.known)}</p>}
        </HowMade>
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
