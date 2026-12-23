import { useState } from "react";
import { SOURCE_KINDS, type SourceKind } from "@/entities/source/types";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SearchInput, Select } from "@/shared/ui/fields";
import { FilterChip } from "@/shared/ui/filters";
import { Btn, EmptyState, Tag } from "@/shared/ui/primitives";
import { LastPost, PerWeek, Relevant, SpeaksFor, StatusTag, Weight } from "./source-cells";
import {
  NOT_SET,
  filterSources,
  nextSort,
  sortSources,
  valueCounts,
  type Sort,
  type SortKey,
  type SourceFacts,
  type SourceFilter,
} from "./source-facts";
import { SOURCE_STATUSES, STATUS_LABEL, STATUS_MEANS } from "./source-status";
import { brokenText, speaksForText } from "./source-text";
import type { Counts } from "./sources-yield";

const ALL: SourceFilter = { query: "" };

/** Every monitored source on one row: does it work, and what did it give. A row opens its sheet. */
export function SourceWatchlist({
  facts,
  counts,
  onOpen,
}: {
  facts: readonly SourceFacts[];
  /** Null while the posts are counted. */
  counts: Counts | null;
  onOpen: (sourceId: string) => void;
}) {
  const [filter, setFilter] = useState<SourceFilter>(ALL);
  const [sort, setSort] = useState<Sort>({ key: "confirmed", direction: "desc" });
  const change = (c: Partial<SourceFilter>) => setFilter((f) => ({ ...f, ...c }));

  const shown = sortSources(filterSources(facts, filter), sort);
  const broken = shown.filter((f) => f.standing.status === "broken");
  const others = shown.filter((f) => f.standing.status !== "broken");
  const sections = [
    { id: "broken", label: `Broken · ${broken.length}`, rows: broken },
    { id: "others", label: `Not broken · ${others.length}`, rows: others },
  ].filter((g) => g.rows.length);

  const present = SOURCE_STATUSES.filter((s) => facts.some((f) => f.standing.status === s));
  const kinds = valueCounts(facts.map((f) => f.s.kind));
  const stances = valueCounts(facts.map((f) => f.s.alignment));
  const echoes = facts.filter((f) => f.echo).length;
  const filtered = !!(
    filter.query ||
    filter.status ||
    filter.kind ||
    filter.speaksFor ||
    filter.echo
  );

  const by = (key: SortKey) => ({
    direction: sort.key === key ? sort.direction : null,
    onSort: () => setSort((now) => nextSort(now, key)),
  });
  const columns: Column<SourceFacts>[] = [
    {
      id: "name",
      header: "Source",
      className: "w-[30%]",
      sort: by("name"),
      cell: (f) => (
        <div className="min-w-0">
          <Btn
            variant="link"
            aria-haspopup="dialog"
            className="shrink justify-start text-sm [overflow-wrap:anywhere]"
            onClick={() => onOpen(f.s.id)}
          >
            {f.s.name}
          </Btn>
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs font-normal text-muted-foreground">
            {f.s.platform} ·{" "}
            {f.s.kind ? (
              <span>{f.s.kind}</span>
            ) : (
              <span className="text-warning">type not set</span>
            )}
            {f.echo && (
              <Tag
                tone="info"
                title="Its outlet habitually carries the text of another, or the other way round"
              >
                echo network
              </Tag>
            )}
          </p>
          {f.standing.status === "broken" && (
            <p className="text-xs font-normal text-destructive">{brokenText(f.standing)}</p>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      inCard: "aside",
      sort: by("status"),
      cell: (f) => <StatusTag standing={f.standing} counting={!counts} />,
    },
    {
      id: "last",
      header: "Last new post",
      sort: by("last"),
      cell: (f) => <LastPost f={f} counts={counts} />,
    },
    {
      id: "perWeek",
      header: "Posts a week",
      align: "right",
      sort: by("perWeek"),
      cell: (f) => <PerWeek f={f} counts={counts} />,
      cardCell: (f) => (f.standing.status === "broken" ? null : <PerWeek f={f} counts={counts} />),
    },
    {
      id: "relevant",
      header: "Relevant",
      align: "right",
      sort: by("relevant"),
      cell: (f) => <Relevant f={f} />,
      // A card leaves out what says nothing: no posts to judge, a weight nobody has earned.
      cardCell: (f) => (f.y?.stored === 0 ? null : <Relevant f={f} />),
    },
    {
      id: "confirmed",
      header: "Confirmed figures",
      align: "right",
      sort: by("confirmed"),
      cell: (f) => f.confirmed.figures,
    },
    {
      id: "weight",
      header: "Weight",
      align: "right",
      sort: by("weight"),
      cell: (f) => <Weight f={f} />,
      cardCell: (f) => (f.weight?.thin ? null : <Weight f={f} />),
    },
    {
      id: "speaksFor",
      header: "Speaks for",
      sort: by("speaksFor"),
      cell: (f) => <SpeaksFor s={f.s} />,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex min-w-0 flex-col gap-2.5">
        <div role="group" aria-label="Status" className="flex flex-wrap gap-1.5">
          {present.map((s) => (
            <FilterChip
              key={s}
              pressed={filter.status === s}
              onClick={() => change({ status: filter.status === s ? undefined : s })}
            >
              {STATUS_LABEL[s]}{" "}
              <span className="tabular-nums">
                {facts.filter((f) => f.standing.status === s).length}
              </span>
            </FilterChip>
          ))}
          {echoes > 0 && (
            <FilterChip
              pressed={!!filter.echo}
              onClick={() => change({ echo: filter.echo ? undefined : true })}
            >
              In an echo network <span className="tabular-nums">{echoes}</span>
            </FilterChip>
          )}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <SearchInput
            className="col-span-2 sm:w-64"
            label="Filter sources"
            placeholder="Name, address or platform"
            value={filter.query}
            onChange={(query) => change({ query })}
          />
          <Select
            aria-label="Type"
            value={filter.kind ?? ""}
            onChange={(e) =>
              change({ kind: (e.target.value || undefined) as SourceFilter["kind"] })
            }
          >
            <option value="">Any type</option>
            {kinds
              .filter((k) => k.value === NOT_SET || SOURCE_KINDS.includes(k.value as SourceKind))
              .map((k) => (
                <option key={k.value} value={k.value}>
                  {k.value === NOT_SET ? "Type not set" : k.value} ({k.n})
                </option>
              ))}
          </Select>
          <Select
            aria-label="Speaks for"
            value={filter.speaksFor ?? ""}
            onChange={(e) => change({ speaksFor: e.target.value || undefined })}
          >
            <option value="">Any stance</option>
            {stances.map((k) => (
              <option key={k.value} value={k.value}>
                {k.value === NOT_SET ? "Stance not set" : speaksForText(k.value)} ({k.n})
              </option>
            ))}
          </Select>
          {filtered && (
            <Btn
              variant="quiet"
              size="sm"
              className="justify-self-start"
              onClick={() => setFilter(ALL)}
            >
              Clear filters
            </Btn>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {present.map((s) => `${STATUS_LABEL[s]}: ${STATUS_MEANS[s]}.`).join(" ")}
        </p>
      </div>
      {shown.length ? (
        <DataTable
          bare
          label="Monitored sources"
          tableFrom="4xl"
          cardLayout="grid"
          columns={columns}
          rows={shown}
          {...(broken.length ? { sections } : {})}
          rowKey={(f) => f.s.id}
        />
      ) : (
        <EmptyState>No watched source matches the filters.</EmptyState>
      )}
    </div>
  );
}
