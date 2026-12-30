import { useMemo, useState } from "react";
import { measures, measureSections, type Measure } from "@/entities/drone/measure-summary";
import { semanticGroups } from "@/entities/drone/spec-key-healing";
import { displayUnit } from "@/entities/normalization/units";
import { useAttached, useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { SearchInput } from "@/shared/ui/fields";
import { grouped, pct } from "@/shared/ui/format";
import {
  Btn,
  EmptyState,
  Loading,
  PageTitle,
  Panel,
  StandingLegend,
  Tag,
} from "@/shared/ui/primitives";
import { DoubtfulKeys, SharedMeasures } from "./key-panels";
import { EndCell, SpreadLine } from "./measure-cells";
import { MeasureKeys } from "./measure-keys";
import {
  confirmedShare,
  filterMeasures,
  nextSort,
  sortMeasures,
  type Sort,
  type SortKey,
} from "./measure-list";

const none = <span className="text-xs text-muted-foreground">—</span>;

export function SpecsPage() {
  const drones = useDrones();
  const names = useSystemNames();
  const { catalog } = useServices();
  const attached = useAttached();
  const all = useMemo(() => measures(drones), [drones]);
  const groups = useMemo(() => semanticGroups(drones), [drones]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "systems", direction: "desc" });
  const [single, setSingle] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const found = useMemo(() => filterMeasures(all, query, names.of), [all, query, names]);
  // A search looks everywhere; without one, what a single system has is left out until asked for.
  const alone = query.trim() ? 0 : found.filter((m) => m.systems === 1).length;
  const sections = useMemo(
    () =>
      measureSections(
        sortMeasures(single || query.trim() ? found : found.filter((m) => m.systems > 1), sort),
      ),
    [found, query, single, sort],
  );

  // Until the store attaches, the panel would read "0 measures" before showing real ones.
  if (!attached) return <Loading label="Loading attributes…" />;

  const by = (key: SortKey) => ({
    direction: sort.key === key ? sort.direction : null,
    onSort: () => setSort((now) => nextSort(now, key)),
  });
  const toggle = (m: Measure) => setOpen((o) => (o === m.semantic ? null : m.semantic));

  const show = (key: string, semantic: string) => {
    setQuery(key);
    setOpen(semantic);
    document.getElementById("attributes")?.scrollIntoView({ block: "start" });
  };

  const columns: Column<Measure>[] = [
    {
      id: "label",
      header: "Attribute",
      width: "21%",
      sort: by("label"),
      cell: (m) => (
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-1.5 font-medium">
            {m.label}
            {m.keys.some((k) => k.doubt) && (
              <Tag tone="warning" title="A key filed here may belong to another measure">
                Check key
              </Tag>
            )}
          </p>
          <p className="font-mono text-xs font-normal text-muted-foreground">{m.semantic}</p>
          <Btn
            size="sm"
            variant="link"
            aria-expanded={open === m.semantic}
            aria-label={`Keys filed under ${m.label}`}
            onClick={() => toggle(m)}
          >
            {open === m.semantic
              ? "Hide keys"
              : `${m.keys.length} key${m.keys.length === 1 ? "" : "s"}`}
          </Btn>
        </div>
      ),
    },
    {
      id: "unit",
      header: "Unit",
      width: "8%",
      inCard: "none",
      className: "text-xs text-muted-foreground",
      cell: (m) => (m.span ? (m.span.unit ? displayUnit(m.span.unit) : "number") : "text"),
    },
    {
      id: "systems",
      header: "Systems",
      width: "8%",
      align: "right",
      inCard: "aside",
      sort: by("systems"),
      className: "font-mono text-xs",
      cell: (m) => m.systems,
      cardCell: (m) => `${m.systems} system${m.systems === 1 ? "" : "s"}`,
    },
    {
      id: "lowest",
      header: "Lowest",
      width: "15%",
      cell: (m) => (m.span ? <EndCell text={m.span.text.min} end={m.lowest!} /> : none),
      cardCell: (m) => (m.span ? <EndCell text={m.span.text.min} end={m.lowest!} /> : null),
    },
    {
      id: "median",
      header: "Median",
      width: "11%",
      sort: by("median"),
      className: "font-mono text-xs",
      cell: (m) => grouped(m.span ? m.span.text.median : m.value),
    },
    {
      id: "highest",
      header: "Highest",
      width: "15%",
      cell: (m) => (m.span ? <EndCell text={m.span.text.max} end={m.highest!} /> : none),
      cardCell: (m) => (m.span ? <EndCell text={m.span.text.max} end={m.highest!} /> : null),
    },
    {
      id: "spread",
      header: "Spread",
      width: "11%",
      inCard: "line",
      cell: (m) => <SpreadLine m={m} />,
      cardCell: (m) => (m.span && m.span.min !== m.span.max ? <SpreadLine m={m} /> : null),
    },
    {
      id: "confirmed",
      header: "Confirmed",
      width: "11%",
      align: "right",
      sort: by("confirmed"),
      className: "font-mono text-xs",
      cell: (m) =>
        m.span ? (
          <>
            {pct(confirmedShare(m)!)}
            <span className="block text-muted-foreground">
              {m.span.confirmed} of {m.span.systems}
            </span>
          </>
        ) : (
          none
        ),
      cardCell: (m) => (m.span ? `${m.span.confirmed} of ${m.span.systems}` : null),
    },
  ];

  return (
    <div className="space-y-6">
      <PageTitle subtitle="Every attribute the catalogue holds, and what its figures run from and to across systems. A figure at an end that cannot be right is a claim to open.">
        Dynamic spec engine
      </PageTitle>
      <DoubtfulKeys rows={all} onShow={show} />
      <Panel id="attributes" title={`${all.length} attributes`} right={<StandingLegend />}>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <SearchInput
            label="Filter attributes"
            value={query}
            onChange={setQuery}
            placeholder="Filter by name, key or system…"
            className="min-w-40 max-w-sm flex-1"
          />
          {alone > 0 && (
            <Btn size="sm" variant="ghost" aria-pressed={single} onClick={() => setSingle(!single)}>
              {single ? "Hide" : "Show"} the {alone} only one system has
            </Btn>
          )}
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          One figure per system, its own consensus. Spread is the lowest to the highest figure on a
          logarithmic scale and the dot is the median; a dashed line means some figures are zero or
          below, and the scale starts at the lowest one above.
        </p>
        {all.length === 0 ? (
          <EmptyState>
            No attributes recorded yet. Ingest reports and any new key the extractor finds will
            appear here.
          </EmptyState>
        ) : sections.length === 0 ? (
          <EmptyState>No attributes match the filter.</EmptyState>
        ) : (
          <DataTable
            label="Attributes"
            bare
            columns={columns}
            rows={[]}
            sections={sections.map((g) => ({ ...g, label: `${g.label} · ${g.rows.length}` }))}
            rowKey={(m) => m.semantic}
            tableFrom="5xl"
            cardLayout="grid"
            below={(m) =>
              open === m.semantic ? <MeasureKeys keys={m.keys} drones={drones} /> : null
            }
          />
        )}
      </Panel>
      <SharedMeasures groups={groups} onUndo={catalog.withdrawSpecKey} />
    </div>
  );
}
