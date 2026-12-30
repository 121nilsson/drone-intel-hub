import { useMemo, useState, type ReactNode } from "react";
import type { NameOf } from "@/entities/drone/types";
import { useAttached, useDrones, useSystemNames } from "@/shared/infra/use-services";
import { supplyPivot, type PivotRow, type PivotSystem } from "@/entities/drone/supply-pivot";
import { organisationBasis } from "@/entities/drone/organisation-country";
import { organisationNodeId, partNodeId } from "@/entities/link-graph/address";
import { CountryBadge } from "@/shared/ui/country-badge";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { FilterChip } from "@/shared/ui/filters";
import { SearchInput } from "@/shared/ui/fields";
import { ExploreLink, SystemChip } from "@/shared/ui/links";
import { Btn, EmptyNote, Loading, PageTitle, Panel, Segmented, Tag } from "@/shared/ui/primitives";
import { DEFAULT_TAB, rowFor, tabOf, type SupplySearch, type SupplyTab } from "./supply-state";

const TABS: Array<{ id: SupplyTab; label: string }> = [
  { id: "organisations", label: "Organisations" },
  { id: "makers", label: "Makers" },
  { id: "components", label: "Components" },
];

/** Where the row is on the Links page. A feature of the airframe is no part to link systems by. */
const nodeIdOf = (r: PivotRow) =>
  r.kind !== "component" ? organisationNodeId(r.label) : r.feature ? undefined : partNodeId(r.key);

const matches = (r: PivotRow, q: string, nameOf: NameOf) => {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const spelled = r.spellings.map((s) => s.label);
  const systems = r.systems.flatMap((s) => [s.name, nameOf(s)]);
  return [r.label, r.key, ...spelled, ...r.makers, ...r.parts, ...systems]
    .join(" ")
    .toLowerCase()
    .includes(needle);
};

function Countries({ codes }: { codes: string[] }) {
  if (!codes.length) return <span className="text-muted-foreground">origin unknown</span>;
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-1">
      {codes.map((c) => (
        <CountryBadge key={c} code={c} />
      ))}
    </span>
  );
}

/**
 * An organisation's country: one a report stated, else the one its systems share, with what that
 * rests on beside it. "origin unknown" only when the catalogue has nothing to read it from.
 */
function OrgCountry({ r }: { r: PivotRow }) {
  if (r.country)
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <CountryBadge code={r.country.country} />
        <span className="font-mono text-xs text-muted-foreground">
          {organisationBasis(r.country)}
        </span>
      </span>
    );
  return <Countries codes={r.originCountries} />;
}

function Systems({ systems, max = 6 }: { systems: PivotSystem[]; max?: number }) {
  return (
    <span className="flex flex-wrap gap-1">
      {systems.slice(0, max).map((s) => (
        <SystemChip key={s.id} id={s.id} name={s.name} />
      ))}
      {systems.length > max && (
        <span className="font-mono text-xs text-muted-foreground">+{systems.length - max}</span>
      )}
    </span>
  );
}

const SIDE_LABEL = { RU: "Russia", UA: "Ukraine", both: "Both", neither: "Neither" } as const;

const ALL_SIDES = ["RU", "UA", "both", "neither"] as const;

/** The systems each side operates, by name: what "shared across sides" is made of. */
function Sides({ r, sides }: { r: PivotRow; sides: readonly (keyof typeof SIDE_LABEL)[] }) {
  return (
    <span className="block space-y-1">
      {sides.map((side) => {
        const systems = r.systems.filter((s) => s.side === side);
        if (!systems.length) return null;
        return (
          <span key={side} className="flex flex-wrap items-center gap-1">
            <span className="text-xs text-muted-foreground">{SIDE_LABEL[side]}:</span>
            <Systems systems={systems} max={3} />
          </span>
        );
      })}
    </span>
  );
}

/** What the flag rests on, so a reader can weigh it: how many systems each side operates. */
function sidesTitle(r: PivotRow): string {
  const of = (side: PivotSystem["side"]) => r.systems.filter((s) => s.side === side);
  return `Operated by Russia's side: ${of("RU").length}. Operated by Ukraine's side: ${of("UA").length}. A system both operate counts for neither.`;
}

function Signals({ r }: { r: PivotRow }) {
  return (
    <span className="flex flex-wrap gap-1">
      {r.sharedAcrossSides && (
        <span className="block space-y-1">
          <Tag tone="warning" title={sidesTitle(r)}>
            shared across sides
          </Tag>
          {/* The makers' tab names every side in a place of its own. */}
          {r.kind !== "maker" && <Sides r={r} sides={["RU", "UA"]} />}
        </span>
      )}
      {r.mixedOrigins.length > 0 && (
        <Tag tone="muted" caps={false} title="Systems of more than one origin country carry it">
          origins: {r.mixedOrigins.join(", ")}
        </Tag>
      )}
      {r.unknown && <Tag tone="muted">maker not stated</Tag>}
    </span>
  );
}

/** Who makes a part, without the reports that do not say when another does. */
const madeBy = (r: PivotRow): string => r.makers.filter((m) => m !== "Unknown").join(", ");

/** A part or maker without a report is from the starting data, which was entered by hand. */
const noReport = (r: PivotRow) => (r.kind === "organisation" ? "sources unknown" : "no source");

const reports = (r: PivotRow) =>
  r.reportCount === null ? (
    <span className="text-muted-foreground">{noReport(r)}</span>
  ) : (
    r.reportCount
  );

/** What a card says about the row beside its country: the short columns of each tab, as one line. */
const ABOUT: Record<SupplyTab, (r: PivotRow) => string> = {
  components: (r) => [r.category, madeBy(r) || "maker unknown"].filter(Boolean).join(" · "),
  makers: (r) => r.parts.slice(0, 3).join(", "),
  organisations: (r) => r.roles.join(", "),
};

/**
 * A row where the table has no room: name, what it is, the two counts, and the systems that use it
 * across the whole width, since a column of chips one chip wide is what made these rows tall.
 */
function PivotCard({
  r,
  name,
  about,
  origin,
}: {
  r: PivotRow;
  name: ReactNode;
  about: string;
  origin: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="grid items-baseline gap-x-4 gap-y-1 @xl/table:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_13rem]">
        <div className="min-w-0">{name}</div>
        <div className="min-w-0 space-y-0.5 text-sm">
          {origin}
          {about && <p className="text-xs text-muted-foreground">{about}</p>}
        </div>
        <p className="font-mono text-xs text-muted-foreground @xl/table:text-right">
          <span className="whitespace-nowrap">
            {r.systems.length} system{r.systems.length === 1 ? "" : "s"}
          </span>{" "}
          <span className="whitespace-nowrap">
            ·{" "}
            {r.reportCount === null
              ? noReport(r)
              : `${r.reportCount} report${r.reportCount === 1 ? "" : "s"}`}
          </span>
        </p>
      </div>
      {(r.sharedAcrossSides || r.mixedOrigins.length > 0 || r.unknown) && <Signals r={r} />}
      {r.kind === "maker" ? <Sides r={r} sides={ALL_SIDES} /> : <Systems systems={r.systems} />}
    </div>
  );
}

/** Rows held out of the table, as a number that opens. */
function Apart({ title, rows }: { title: string; rows: PivotRow[] }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <DisclosureRow
      as="div"
      title={title}
      count={rows.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <ul className="space-y-1.5 text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words">{r.label}</span>
            <Systems systems={r.systems} />
          </li>
        ))}
      </ul>
    </DisclosureRow>
  );
}

export function SupplyChainPage({
  url,
  setUrl,
}: {
  url: SupplySearch;
  setUrl: (next: SupplySearch) => void;
}) {
  const drones = useDrones();
  const names = useSystemNames();
  const attached = useAttached();
  const pivot = useMemo(
    () => supplyPivot(drones, { joinSpellings: true, nameOf: names.of }),
    [drones, names.of],
  );
  const tab = tabOf(url, pivot);
  const q = url.q ?? "";
  const set = (patch: Partial<Record<keyof SupplySearch, unknown>>) => {
    const merged: Record<string, unknown> = { ...url, tab, ...patch };
    if (merged["tab"] === DEFAULT_TAB) delete merged["tab"];
    for (const k of Object.keys(merged))
      if (merged[k] === undefined || merged[k] === "") delete merged[k];
    setUrl(merged as SupplySearch);
  };

  const all = pivot[tab];
  const found = useMemo(
    () => all.filter((r) => matches(r, q, names.of) && (!url.multi || r.systems.length >= 2)),
    [all, q, url.multi, names.of],
  );
  // A component no report names, on one system, says only that the system has such a part.
  // A radome or a weapons bay is no part of its own, on however many systems.
  const listed = (r: PivotRow) =>
    r.kind !== "component" || (!r.feature && (r.named === true || r.systems.length >= 2));
  const rows = found.filter(listed);
  const apart = found.filter((r) => !listed(r));
  const selected = rowFor(all, url.sel);
  const explore = selected && nodeIdOf(selected);
  const pick = (r: PivotRow) => set({ sel: r === selected ? undefined : r.key });

  const nameCol: Column<PivotRow> = {
    id: "name",
    header: tab === "components" ? "Component" : tab === "makers" ? "Maker" : "Organisation",
    cell: (r) => (
      <Btn
        size="sm"
        variant="link"
        aria-pressed={r === selected}
        onClick={() => pick(r)}
        className="text-left font-medium text-foreground hover:text-primary aria-pressed:text-primary pointer-coarse:min-h-10"
      >
        {r.label}
      </Btn>
    ),
  };
  const countCol: Column<PivotRow> = {
    id: "systems",
    header: "Systems",
    align: "right",
    cell: (r) => <span className="font-mono tabular-nums">{r.systems.length}</span>,
  };
  const chipsCol: Column<PivotRow> = {
    id: "chips",
    header: "Used by",
    className: "min-w-56",
    cell: (r) => <Systems systems={r.systems} />,
  };
  const sigCol: Column<PivotRow> = {
    id: "signals",
    header: "Signal",
    className: "min-w-36",
    cell: (r) => <Signals r={r} />,
  };
  const repCol: Column<PivotRow> = {
    id: "reports",
    header: "Reports",
    align: "right",
    cell: reports,
  };

  const origin = (r: PivotRow) =>
    tab === "organisations" ? <OrgCountry r={r} /> : <Countries codes={r.originCountries} />;

  const columns: Column<PivotRow>[] =
    tab === "components"
      ? [
          nameCol,
          { id: "category", header: "Category", cell: (r) => r.category ?? "—" },
          { id: "maker", header: "Maker", cell: (r) => madeBy(r) || "Unknown" },
          { id: "origin", header: "Origin", cell: origin },
          countCol,
          repCol,
          sigCol,
          chipsCol,
        ]
      : tab === "makers"
        ? [
            nameCol,
            { id: "origin", header: "Country", cell: origin },
            { id: "parts", header: "Parts", cell: (r) => r.parts.slice(0, 3).join(", ") || "—" },
            countCol,
            repCol,
            {
              id: "sides",
              header: "Used by, per operating side",
              className: "min-w-64",
              cell: (r) => <Sides r={r} sides={ALL_SIDES} />,
            },
            sigCol,
          ]
        : [
            nameCol,
            { id: "roles", header: "Roles", cell: (r) => r.roles.join(", ") || "—" },
            { id: "origin", header: "Country", cell: origin },
            countCol,
            repCol,
            sigCol,
            chipsCol,
          ];

  // Before the store attaches the list holds the starting data, whose counts are not the catalogue's.
  if (!attached) return <Loading label="Loading supply chain…" />;
  return (
    <div className="space-y-4">
      <PageTitle subtitle="Which systems use a part, a maker or an organisation, and from which countries.">
        Supply chain
      </PageTitle>
      <Segmented
        label="Pivot"
        value={tab}
        options={TABS.map((t) => ({
          value: t.id,
          label: `${t.label} (${pivot[t.id].filter(listed).length})`,
        }))}
        onChange={(t) => set({ tab: t, sel: undefined })}
      />
      <SearchInput
        label="Search the supply chain"
        value={q}
        onChange={(v) => set({ q: v })}
        placeholder="Search an engine, a chip, a maker or a system…"
      />
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto font-mono text-xs text-muted-foreground" role="status">
          {rows.length} {tab}
        </p>
        <FilterChip
          pressed={!!url.multi}
          onClick={() => set({ multi: url.multi ? undefined : true })}
        >
          Shared by 2+ systems
        </FilterChip>
      </div>
      {selected && (
        <Panel title={selected.label} right={explore && <ExploreLink focus={explore} />}>
          <div className="space-y-2 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              {selected.kind === "organisation" ? (
                <OrgCountry r={selected} />
              ) : (
                <Countries codes={selected.originCountries} />
              )}
              <Signals r={selected} />
              <span className="font-mono text-xs text-muted-foreground">
                {selected.systems.length} systems · reports: {reports(selected)}
              </span>
            </p>
            {selected.spellings.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Also written {selected.spellings.map((s) => s.label).join(", ")}
              </p>
            )}
            <ul className="space-y-1">
              {selected.systems.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2">
                  <SystemChip id={s.id} name={s.name} />
                  <CountryBadge code={s.origin} />
                  {s.side !== "neither" && (
                    <span className="font-mono text-xs text-muted-foreground">
                      {s.side === "both" ? "operated by RU and UA" : `operated by ${s.side}`}
                    </span>
                  )}
                  {s.roles && (
                    <span className="font-mono text-xs text-muted-foreground">
                      {s.roles.join(", ")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}
      {rows.length ? (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => `${r.kind}:${r.key}`}
          tableFrom="6xl"
          card={(r) => (
            <PivotCard r={r} name={nameCol.cell(r)} about={ABOUT[tab](r)} origin={origin(r)} />
          )}
          label={`Supply chain ${tab}`}
          testId="supply-table"
        />
      ) : (
        <EmptyNote>
          Nothing matches. Components and organisations appear as reports name them.
        </EmptyNote>
      )}
      <Apart
        title="Parts without a model name, each on one system"
        rows={apart.filter((r) => !r.feature)}
      />
      <Apart
        title="Features of the airframe: radomes, bays, intakes"
        rows={apart.filter((r) => r.feature)}
      />
    </div>
  );
}
